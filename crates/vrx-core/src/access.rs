//! Who may join an instance.
//!
//! Every platform names its instance types differently and means the same
//! handful of things. VRX has one ladder for all of them, so color, sorting and
//! wording are written once. A platform's parser picks the step.

use crate::Platform;

/// Most open first, then the same again for groups.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum AccessTier {
    Public,
    /// Friends of whoever is there.
    FriendsPlus,
    Friends,
    /// Invited, and anyone inside can invite.
    InvitePlus,
    Invite,
    GroupPublic,
    /// Members, and friends of whoever is there.
    GroupPlus,
    Group,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum Access {
    Tier(AccessTier),
    /// A local instance nobody else can reach.
    OfflineInstance,
    /// The platform sent a value VRX does not know. Never shown as a guess.
    Unknown,
}

/// Who may join an instance, and on which platform.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub struct InstanceAccess {
    pub platform: Platform,
    pub access: Access,
}

/// Which moderation rules apply in an instance. Separate from who may join, and
/// every platform draws the line somewhere else.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum PolicySpace {
    Public,
    Private,
    Unknown,
}

impl AccessTier {
    pub const ALL: [Self; 8] = [
        Self::Public,
        Self::FriendsPlus,
        Self::Friends,
        Self::InvitePlus,
        Self::Invite,
        Self::GroupPublic,
        Self::GroupPlus,
        Self::Group,
    ];

    pub const fn on(self, platform: Platform) -> InstanceAccess {
        Access::Tier(self).on(platform)
    }
}

impl Access {
    pub const fn on(self, platform: Platform) -> InstanceAccess {
        InstanceAccess {
            platform,
            access: self,
        }
    }
}

impl InstanceAccess {
    /// Whether a Join can go there at all. Whoever is not let in is turned away
    /// by the game.
    pub const fn can_be_joined(self) -> bool {
        match self.access {
            Access::Tier(_) | Access::Unknown => true,
            Access::OfflineInstance => false,
        }
    }

    /// Whether anyone can go in, or anyone of the public through a group.
    pub const fn is_public(self) -> bool {
        match self.access {
            Access::Tier(AccessTier::Public | AccessTier::GroupPublic) => true,
            Access::Tier(
                AccessTier::FriendsPlus
                | AccessTier::Friends
                | AccessTier::InvitePlus
                | AccessTier::Invite
                | AccessTier::GroupPlus
                | AccessTier::Group,
            )
            | Access::OfflineInstance
            | Access::Unknown => false,
        }
    }

    pub fn policy_space(self) -> PolicySpace {
        match self.access {
            Access::Tier(tier) if self.platform.info().public_spaces.contains(&tier) => {
                PolicySpace::Public
            }
            Access::Tier(_) | Access::OfflineInstance => PolicySpace::Private,
            Access::Unknown => PolicySpace::Unknown,
        }
    }
}
