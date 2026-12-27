use vrx_core::{Access, AccessTier};

use super::wire::{privacy_code as code, privacy_name as name};

/// The privacy number the live connection sends.
pub fn access_from_code(raw: i64) -> Access {
    Access::Tier(match raw {
        code::PUBLIC => AccessTier::Public,
        code::FRIENDS_OF_FRIENDS => AccessTier::FriendsPlus,
        code::FRIENDS => AccessTier::Friends,
        code::GROUP => AccessTier::Group,
        code::EVERYONE_CAN_INVITE => AccessTier::InvitePlus,
        code::OWNER_MUST_INVITE => AccessTier::Invite,
        code::GROUPS_PLUS => AccessTier::GroupPlus,
        code::GROUP_PUBLIC => AccessTier::GroupPublic,
        _ => return Access::Unknown,
    })
}

/// The privacy name web requests send. Capitals, spaces and punctuation do not
/// matter; digits do, so a future `Friends2` is unknown rather than Friends.
pub fn access_from_name(raw: &str) -> Access {
    let key: String = raw
        .to_lowercase()
        .chars()
        .filter(char::is_ascii_alphanumeric)
        .collect();
    Access::Tier(match key.as_str() {
        name::PUBLIC => AccessTier::Public,
        name::FRIENDS_OF_FRIENDS => AccessTier::FriendsPlus,
        name::FRIENDS => AccessTier::Friends,
        name::GROUP | name::GROUPS_ONLY => AccessTier::Group,
        name::EVERYONE_CAN_INVITE => AccessTier::InvitePlus,
        name::OWNER_MUST_INVITE => AccessTier::Invite,
        name::GROUP_PLUS | name::GROUPS_PLUS => AccessTier::GroupPlus,
        name::GROUP_PUBLIC | name::GROUPS_PUBLIC => AccessTier::GroupPublic,
        _ => return Access::Unknown,
    })
}
