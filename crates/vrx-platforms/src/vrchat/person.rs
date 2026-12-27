//! Reads a person. The list of friends, live messages and searches all send them
//! the same way.

use serde_json::Value;
use vrx_core::{Friend, Platform, Presence, TrustRank};

use super::{
    account::is_user_id,
    fields::{NAME, SMALL, line, picture},
    location::place,
    presence::parse_status,
    wire::trust,
};

/// Where their picture can be, the one they chose for themselves first. VRChat
/// sends `""` for what they did not set.
const PICTURES: [&str; 5] = [
    "iconUrl",
    "userIcon",
    "profilePicOverrideThumbnail",
    "currentAvatarThumbnailImageUrl",
    "currentAvatarImageUrl",
];

/// `None` when VRX cannot be sure who it is or what they want others to see.
/// `presence` comes from somewhere else in the answer.
pub fn person(raw: &Value, presence: Presence) -> Option<Friend> {
    let id = raw["id"].as_str().filter(|id| is_user_id(id))?;
    let name = line(&raw["displayName"], NAME)?;
    let status = text_or_nothing(&raw["status"])?;
    let location = text_or_nothing(&raw["location"])?;
    let mut person = Friend::new(Platform::VrChat, id.to_owned(), name, presence);
    let mut pictures = PICTURES.iter();
    person.picture = pictures.find_map(|field| picture(&raw[*field], SMALL));
    person.status = parse_status(status);
    person.says = line(&raw["statusDescription"], NAME);
    person.trust = Some(trust_rank(&raw["tags"]));
    // Whoever is not in a world may still have an old one here.
    let location = location.filter(|_| presence == Presence::InGame);
    Some(person.in_place(location.and_then(place)))
}

/// `None` when there is something, but not text.
fn text_or_nothing(value: &Value) -> Option<Option<&str>> {
    if value.is_null() {
        Some(None)
    } else {
        value.as_str().map(Some)
    }
}

/// The highest rank counts. Without any, somebody is a visitor.
fn trust_rank(tags: &Value) -> TrustRank {
    let has = |tag: &str| {
        let mut tags = tags.as_array().into_iter().flatten();
        tags.any(|one| one.as_str() == Some(tag))
    };
    if trust::NUISANCE.iter().any(|tag| has(tag)) {
        return TrustRank::Nuisance;
    }
    let ranks = [
        (trust::TRUSTED_USER, TrustRank::TrustedUser),
        (trust::KNOWN_USER, TrustRank::KnownUser),
        (trust::USER, TrustRank::User),
        (trust::NEW_USER, TrustRank::NewUser),
    ];
    let rank = ranks.into_iter().find(|(tag, _)| has(tag));
    rank.map_or(TrustRank::Visitor, |(_, rank)| rank)
}

#[cfg(test)]
mod tests {
    use serde_json::json;
    use vrx_core::{AccessTier, UserStatus, Whereabouts};

    use super::*;

    const ID: &str = "usr_00000000-0000-4000-8000-000000000002";

    fn with(fields: &Value) -> Value {
        let mut raw = json!({ "id": ID, "displayName": "Nova" });
        for (name, value) in fields.as_object().expect("some fields") {
            raw[name] = value.clone();
        }
        raw
    }

    fn nova(fields: &Value) -> Option<Friend> {
        person(&with(fields), Presence::InGame)
    }

    #[test]
    fn everything_about_a_person_is_read() {
        let friend = nova(&json!({
            "status": "join me",
            "statusDescription": " exploring ",
            "location": "wrld_a:123~hidden(usr_x)~region(eu)",
            "tags": ["system_trust_known", "language_eng"],
            "iconUrl": "",
            "currentAvatarThumbnailImageUrl": "https://api.vrchat.cloud/api/1/image/file_1/1/256",
        }))
        .expect("a person");
        assert_eq!((friend.id.as_str(), friend.name.as_str()), (ID, "Nova"));
        assert_eq!(friend.status, Some(UserStatus::JoinMe));
        assert_eq!(friend.says.as_deref(), Some("exploring"));
        assert_eq!(friend.trust, Some(TrustRank::User));
        assert_eq!(
            friend.picture.as_deref(),
            Some("https://api.vrchat.cloud/api/1/image/file_1/1/256")
        );
        let Whereabouts::At(place) = friend.whereabouts() else {
            panic!("no place");
        };
        assert_eq!(
            (place.world_id.as_str(), place.world.as_str()),
            ("wrld_a", "")
        );
        assert_eq!(place.instance_id, "123~hidden(usr_x)~region(eu)");
        assert_eq!(place.access, AccessTier::FriendsPlus.on(Platform::VrChat));
    }

    #[test]
    fn someone_without_an_id_or_a_name_is_nobody() {
        for odd in [
            json!({ "id": null }),
            json!({ "id": "usr_1/.." }),
            json!({ "displayName": " " }),
            json!({ "displayName": 4 }),
            // It could have said that they do not want to be found.
            json!({ "status": 4 }),
            json!({ "location": {} }),
        ] {
            assert_eq!(nova(&odd), None, "{odd}");
        }
        for odd in [json!(null), json!([]), json!("usr_1")] {
            assert_eq!(person(&odd, Presence::InGame), None);
        }
    }

    #[test]
    fn what_is_odd_but_only_nice_to_have_is_left_out() {
        let odd = json!({
            "statusDescription": 1, "tags": "x", "iconUrl": [], "status": null,
        });
        let friend = nova(&odd).expect("a person");
        assert_eq!((friend.says, friend.picture), (None, None));
        assert_eq!(friend.status, None);
        assert_eq!(friend.trust, Some(TrustRank::Visitor));
    }

    #[test]
    fn only_someone_in_a_world_has_a_place() {
        let raw = with(&json!({ "location": "wrld_a:1" }));
        for presence in [Presence::Active, Presence::Offline] {
            let mut friend = person(&raw, presence).expect("a person");
            assert_eq!(friend.place_mut(), None);
        }
        for hidden in ["private", "traveling", "traveling:traveling", "offline", ""] {
            let friend = nova(&json!({ "location": hidden })).expect("a person");
            assert_eq!(friend.whereabouts(), Whereabouts::Private, "{hidden}");
        }
    }

    #[test]
    fn the_first_picture_that_works_counts() {
        let friend = nova(&json!({
            "iconUrl": "http://files.vrchat.cloud/not-secure.png",
            "userIcon": "https://api.vrchat.cloud/api/1/file/file_00000000-0000-4000-8000-00000000000a/3/file",
            "currentAvatarImageUrl": "https://files.vrchat.cloud/avatar.png",
        }));
        let small =
            "https://api.vrchat.cloud/api/1/image/file_00000000-0000-4000-8000-00000000000a/3/256";
        assert_eq!(friend.and_then(|it| it.picture).as_deref(), Some(small));
    }

    #[test]
    fn the_highest_rank_counts_unless_they_make_trouble() {
        let rank = |tags: &[&str]| trust_rank(&json!(tags));
        assert_eq!(rank(&[]), TrustRank::Visitor);
        assert_eq!(rank(&["system_new_thing"]), TrustRank::Visitor);
        assert_eq!(rank(&["system_trust_basic"]), TrustRank::NewUser);
        assert_eq!(
            rank(&["system_trust_trusted", "system_trust_known"]),
            TrustRank::KnownUser
        );
        assert_eq!(rank(&["system_trust_veteran"]), TrustRank::TrustedUser);
        for troll in ["system_troll", "system_probable_troll"] {
            assert_eq!(rank(&["system_trust_veteran", troll]), TrustRank::Nuisance);
        }
    }
}
