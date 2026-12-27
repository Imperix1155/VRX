//! Whether a friend is around, and what they said about it.
//!
//! Two separate facts. Presence is where the platform says they are. Status is
//! what they chose, and only some platforms have it.

/// Where the platform says a friend is.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum Presence {
    /// In a world.
    InGame,
    /// Online on the website or phone app, not in a world.
    Active,
    Offline,
}

/// The status a friend chose, from most to least open.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum UserStatus {
    JoinMe,
    Online,
    AskMe,
    /// Shown as "Do Not Disturb".
    Busy,
    /// One that VRX does not know. It may be a new way to hide.
    Other,
}

impl UserStatus {
    /// The ones a user can choose for themselves.
    pub const CHOICES: [Self; 4] = [Self::JoinMe, Self::Online, Self::AskMe, Self::Busy];

    /// Ask Me and Do Not Disturb never reveal a world or instance anywhere,
    /// notifications included.
    pub const fn hides_location(self) -> bool {
        match self {
            Self::JoinMe | Self::Online => false,
            Self::AskMe | Self::Busy | Self::Other => true,
        }
    }
}

/// The one thing a friend's ring, dot and status pill show.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum Signal {
    JoinMe,
    Online,
    AskMe,
    Busy,
    Active,
    Offline,
}

impl Signal {
    pub const ALL: [Self; 6] = [
        Self::JoinMe,
        Self::Online,
        Self::AskMe,
        Self::Busy,
        Self::Active,
        Self::Offline,
    ];

    /// Presence first: a friend who went offline keeps their last status, and
    /// it must not make them look online. A friend in a world on a platform
    /// without statuses counts as Online, and so does one whose status VRX does
    /// not know.
    pub const fn new(presence: Presence, status: Option<UserStatus>) -> Self {
        match (presence, status) {
            (Presence::Offline, _) => Self::Offline,
            (Presence::Active, _) => Self::Active,
            (Presence::InGame, None | Some(UserStatus::Online | UserStatus::Other)) => Self::Online,
            (Presence::InGame, Some(UserStatus::JoinMe)) => Self::JoinMe,
            (Presence::InGame, Some(UserStatus::AskMe)) => Self::AskMe,
            (Presence::InGame, Some(UserStatus::Busy)) => Self::Busy,
        }
    }
}
