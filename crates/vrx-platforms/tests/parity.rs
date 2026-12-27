//! The Rust parsers must answer exactly as VRX 1 does.
//!
//! The fixtures are the answers of VRX 1's own parsers, recorded from
//! Imperix1155/VRX at 824db4cf.

#![allow(clippy::unwrap_used)]

use serde_json::Value;
use vrx_core::{
    Access, AccessTier, InstanceAccess, Platform, PolicySpace, Presence, Signal, UserStatus,
};
use vrx_platforms::{chilloutvr, vrchat};

fn rows(json: &str) -> Vec<Value> {
    let rows: Vec<Value> = serde_json::from_str(json).unwrap();
    assert!(!rows.is_empty());
    rows
}

/// VRX 1's name for a value, so both sides compare as text.
fn tier_name(tier: AccessTier) -> &'static str {
    match tier {
        AccessTier::Public => "public",
        AccessTier::FriendsPlus => "friends-plus",
        AccessTier::Friends => "friends",
        AccessTier::InvitePlus => "invite-plus",
        AccessTier::Invite => "invite",
        AccessTier::GroupPublic => "group-public",
        AccessTier::GroupPlus => "group-plus",
        AccessTier::Group => "group",
    }
}

/// VRX 1 names ChilloutVR's types separately.
fn chilloutvr_name(access: Access) -> &'static str {
    match access {
        Access::Tier(AccessTier::FriendsPlus) => "friends-of-friends",
        Access::Tier(AccessTier::InvitePlus) => "everyone-can-invite",
        Access::Tier(AccessTier::Invite) => "owner-must-invite",
        Access::Tier(AccessTier::GroupPlus) => "friends-of-members",
        Access::Tier(AccessTier::Group) => "members-only",
        Access::Tier(tier) => tier_name(tier),
        Access::OfflineInstance => "offline",
        Access::Unknown => "unknown",
    }
}

fn assert_shared_fields(instance: InstanceAccess, expected: &Value) {
    let policy = match instance.policy_space() {
        PolicySpace::Public => "public",
        PolicySpace::Private => "private",
        PolicySpace::Unknown => "unknown",
    };
    assert_eq!(policy, expected["policy"], "policy of {expected}");
    let tier = match instance.access {
        Access::Tier(tier) => Some(tier_name(tier)),
        Access::OfflineInstance | Access::Unknown => None,
    };
    assert_eq!(tier, expected["tier"].as_str(), "tier of {expected}");
}

#[test]
fn vrchat_locations() {
    for row in rows(include_str!("fixtures/vrchat-locations.json")) {
        let input = row["input"].as_str().unwrap();
        let parsed = vrchat::parse_location(input);
        let expected = &row["instance"];
        let Some(location) = parsed else {
            assert!(expected.is_null(), "{input} should name an instance");
            continue;
        };
        assert_eq!(location.world_id, expected["world"], "{input}");
        assert_eq!(location.instance_id, expected["instance"], "{input}");
        assert_eq!(tier_name(location.access), expected["access"], "{input}");
        assert_eq!(
            location.group_id.as_deref(),
            expected["group"].as_str(),
            "{input}"
        );
        // An empty `~region()` is no region here; VRX 1 keeps "".
        let region = expected["region"]
            .as_str()
            .filter(|region| !region.is_empty());
        assert_eq!(location.region.as_deref(), region, "{input}");
        assert_shared_fields(location.access.on(Platform::VrChat), expected);
    }
}

#[test]
fn chilloutvr_privacy() {
    for row in rows(include_str!("fixtures/chilloutvr-privacy.json")) {
        let access = match &row["input"] {
            Value::Number(code) => code
                .as_i64()
                .map_or(Access::Unknown, chilloutvr::access_from_code),
            Value::String(name) => chilloutvr::access_from_name(name),
            Value::Null | Value::Bool(_) | Value::Array(_) | Value::Object(_) => Access::Unknown,
        };
        assert_eq!(chilloutvr_name(access), row["access"], "{}", row["input"]);
        assert_shared_fields(access.on(Platform::ChilloutVr), &row);
    }
}

#[test]
fn vrchat_status_and_signal() {
    for row in rows(include_str!("fixtures/vrchat-presence.json")) {
        let status = vrchat::parse_status(row["status"].as_str());
        let status_name = status.map(|status| match status {
            UserStatus::JoinMe => "join-me",
            // VRX 1 calls a new one Online, too, and shows where they are.
            UserStatus::Online | UserStatus::Other => "online",
            UserStatus::AskMe => "ask-me",
            UserStatus::Busy => "dnd",
        });
        assert_eq!(status_name, row["parsedStatus"].as_str(), "{row}");

        let presence = match row["presence"].as_str().unwrap() {
            "in-game" => Presence::InGame,
            "active" => Presence::Active,
            "offline" => Presence::Offline,
            other => panic!("unexpected presence {other}"),
        };
        let signal = match Signal::new(presence, status) {
            Signal::JoinMe => "Join Me",
            Signal::Online => "Online",
            Signal::AskMe => "Ask Me",
            Signal::Busy => "Do Not Disturb",
            Signal::Active => "Active",
            Signal::Offline => "Offline",
        };
        assert_eq!(signal, row["signal"], "{row}");
    }
}
