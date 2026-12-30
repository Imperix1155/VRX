//! The words VRX uses for platforms, friends and instances.
//!
//! Pure values: no network, no files, no UI. Raw platform values never reach
//! this crate; `vrx-platforms` turns them into these enums first. Match on them
//! without a `_ =>` arm, so adding a platform or an access type makes the
//! compiler list every place that has to handle it.

mod access;
mod belongings;
mod events;
mod favorites;
mod me;
mod names;
mod people;
mod platform;
mod presence;
mod secret;
mod tags;
mod worlds;

pub use access::{Access, AccessTier, InstanceAccess, PolicySpace};
pub use belongings::{Avatar, Group};
pub use events::{Event, Happening, InboxItem, Request, Visit};
pub use favorites::{
    FavoriteChange, FavoriteGroup, FavoriteKind, FavoriteWorld, FavoriteWorlds, Favorites, InGroup,
};
pub use me::{ABOUT_LONGEST, MyChanges, MyProfile, MyStatus, PRONOUNS_LONGEST, SAYS_LONGEST};
pub use names::{find_in, folded, name_order};
pub use people::{Friend, Mark, Person, Place, Profile, TrustRank, Whereabouts};
pub use platform::{ActivePlatforms, Feature, Platform, PlatformInfo, SignInName};
pub use presence::{Presence, Signal, UserStatus};
pub use secret::Secret;
pub use tags::{TAGS, TagDef, TagFamily, find_tag};
pub use worlds::{Door, Rating, Room, World};
