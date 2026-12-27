//! What happened: the activity feed and the inbox.

use std::time::SystemTime;

use crate::{Place, Platform};

/// Something a friend did.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Event {
    pub platform: Platform,
    pub friend_id: String,
    /// Their name when it happened.
    pub name: String,
    pub what: Happening,
    pub at: SystemTime,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Happening {
    /// Came online, and into which world when that could be seen.
    Online(Option<Visit>),
    Offline,
    /// Went to another world.
    World(Visit),
    /// Changed their name from this one.
    Renamed(String),
    Added,
    Removed,
}

/// A world somebody went to.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Visit {
    pub world_id: String,
    /// Its name, as in [`Place::world_name`]. Empty until that is known.
    pub world: String,
}

impl From<&Place> for Visit {
    fn from(place: &Place) -> Self {
        Self {
            world_id: place.world_id.clone(),
            world: place.world_name().unwrap_or_default().to_owned(),
        }
    }
}

/// Something that waits for the user.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct InboxItem {
    pub platform: Platform,
    pub id: String,
    pub from: String,
    /// The account of whoever sent it.
    pub from_id: String,
    pub what: Request,
    pub at: SystemTime,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Request {
    Friend,
    /// Come here, when the platform said where.
    Invite(Option<Place>),
    /// They want an invite to where the user is.
    AsksForInvite,
}
