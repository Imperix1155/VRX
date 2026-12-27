//! Which platforms exist, what each one can do, and which ones the user has on.

use serde::{Deserialize, Serialize};

use crate::{AccessTier, Signal};

/// Something only some platforms have. Views ask [`Platform::supports`] and
/// leave the control out when the answer is no. What a platform says about somebody needs
/// none of these: where it says nothing, there is nothing to show.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum Feature {
    /// Rating a world.
    WorldVoting,
    /// Picking desktop or VR in the join link itself.
    LaunchMode,
    /// Groups of favorite friends and worlds, which the game shows too.
    Favorites,
    /// A note about somebody that the account keeps.
    Notes,
    /// Reports from private spaces are handled by the rules of public ones.
    StrictReports,
}

/// What a platform calls its users when they sign in.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum SignInName {
    NameOrEmail,
    Email,
}

/// What VRX knows about a platform. The rest of the app reads these facts and
/// never asks which platform it is.
#[derive(Clone, Copy, Debug)]
pub struct PlatformInfo {
    /// Up to 12 letters, to fit its pill.
    pub name: &'static str,
    /// The short pill, 2 to 4 letters.
    pub acronym: &'static str,
    /// What goes with the password.
    pub signs_in_with: SignInName,
    /// What a friend's status can be here.
    pub signals: &'static [Signal],
    pub features: &'static [Feature],
    /// The instances that follow this platform's public moderation rules. All
    /// others are private spaces.
    pub public_spaces: &'static [AccessTier],
}

/// Writes the `Platform` enum from one list, so a platform cannot be half added.
macro_rules! platforms {
    ($($platform:ident => $info:expr,)+) => {
        /// A social VR platform VRX supports.
        ///
        /// Settings files hold these names, so renaming one forgets a choice.
        #[derive(
            Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize,
        )]
        pub enum Platform {
            $($platform,)+
        }

        impl Platform {
            /// Every platform, in the order VRX lists them.
            pub const ALL: &'static [Self] = &[$(Self::$platform,)+];

            pub const fn info(self) -> PlatformInfo {
                match self {
                    $(Self::$platform => $info,)+
                }
            }
        }
    };
}

// To add a platform, add a block here. docs/PLATFORMS.md has the rest.
platforms! {
    VrChat => PlatformInfo {
        name: "VRChat",
        acronym: "VRC",
        signs_in_with: SignInName::NameOrEmail,
        signals: &[
            Signal::JoinMe,
            Signal::Online,
            Signal::AskMe,
            Signal::Busy,
            Signal::Active,
            Signal::Offline,
        ],
        features: &[
            Feature::WorldVoting,
            Feature::Favorites,
            Feature::Notes,
            Feature::StrictReports,
        ],
        public_spaces: &[AccessTier::Public, AccessTier::GroupPublic],
    },
    ChilloutVr => PlatformInfo {
        name: "ChilloutVR",
        acronym: "CVR",
        signs_in_with: SignInName::Email,
        signals: &[Signal::Online, Signal::Offline],
        features: &[Feature::LaunchMode, Feature::Favorites, Feature::Notes],
        public_spaces: &[
            AccessTier::Public,
            AccessTier::FriendsPlus,
            AccessTier::GroupPublic,
            AccessTier::GroupPlus,
        ],
    },
}

impl Platform {
    pub fn supports(self, feature: Feature) -> bool {
        self.info().features.contains(&feature)
    }

    /// Whether a friend's status can keep where they are to themselves.
    pub fn lets_hide(self) -> bool {
        let hides = |signal| matches!(signal, &Signal::AskMe | &Signal::Busy);
        self.info().signals.iter().any(hides)
    }
}

/// The platforms the user has turned on: always at least one, never repeated,
/// always in [`Platform::ALL`] order.
///
/// Every view reads this instead of naming platforms. A platform that is off
/// shows up nowhere but Settings → Accounts, which lists [`Platform::ALL`].
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ActivePlatforms(Vec<Platform>);

impl ActivePlatforms {
    /// `None` when nothing is turned on, which is the sign-in screen's case.
    pub fn new(enabled: &[Platform]) -> Option<Self> {
        let active: Vec<_> = Platform::ALL
            .iter()
            .copied()
            .filter(|platform| enabled.contains(platform))
            .collect();
        (!active.is_empty()).then_some(Self(active))
    }

    pub fn all() -> Self {
        Self(Platform::ALL.to_vec())
    }

    pub fn iter(&self) -> impl ExactSizeIterator<Item = Platform> + '_ {
        self.0.iter().copied()
    }

    pub fn contains(&self, platform: Platform) -> bool {
        self.0.contains(&platform)
    }

    /// The first and last platform, the same one when only one is on.
    pub fn ends(&self) -> (Platform, Platform) {
        (self.0[0], self.0[self.0.len() - 1])
    }

    /// One platform on. The platform filter and platform pills disappear,
    /// because they would say the same thing everywhere.
    pub fn is_mono(&self) -> bool {
        self.0.len() == 1
    }

    /// Every status a friend can have on the active platforms, for filters.
    pub fn signals(&self) -> impl Iterator<Item = Signal> + '_ {
        let has = |signal| self.iter().any(|on| on.info().signals.contains(signal));
        Signal::ALL
            .iter()
            .filter(move |signal| has(signal))
            .copied()
    }

    /// Whether any active platform has `feature`, so a view can drop a whole
    /// section when none does.
    pub fn any_supports(&self, feature: Feature) -> bool {
        self.iter().any(|platform| platform.supports(feature))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn active_platforms_are_ordered_unique_and_never_empty() {
        let backwards_twice: Vec<_> = Platform::ALL
            .iter()
            .rev()
            .chain(Platform::ALL)
            .copied()
            .collect();
        assert_eq!(
            ActivePlatforms::new(&backwards_twice),
            Some(ActivePlatforms::all())
        );
        assert_eq!(ActivePlatforms::new(&[]), None);
    }

    /// Both platform pills have a set width: `PLATFORM_ACRONYM_WIDTH` and
    /// `PLATFORM_NAME_WIDTH`.
    #[test]
    fn names_and_acronyms_fit_their_pills() {
        for platform in Platform::ALL {
            assert!(platform.info().name.chars().count() <= 12, "{platform:?}");
        }
        let acronyms: Vec<_> = Platform::ALL.iter().map(|on| on.info().acronym).collect();
        for (index, acronym) in acronyms.iter().enumerate() {
            assert!((2..=4).contains(&acronym.chars().count()), "{acronym}");
            assert!(!acronyms[index + 1..].contains(acronym), "{acronym}");
        }
    }

    #[test]
    fn one_platform_is_mono_and_hides_the_others_features() {
        let mono = ActivePlatforms::new(&[Platform::ChilloutVr]).unwrap();
        assert!(mono.is_mono());
        assert!(!mono.contains(Platform::VrChat));
        assert!(!mono.any_supports(Feature::WorldVoting));
        assert!(mono.signals().eq([Signal::Online, Signal::Offline]));
        assert!(!ActivePlatforms::all().is_mono());
        assert!(ActivePlatforms::all().any_supports(Feature::WorldVoting));
    }
}
