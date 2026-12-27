//! Worlds, and the instances of them that are running.

use std::time::SystemTime;

use crate::{InstanceAccess, Mark, Platform};

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct World {
    pub platform: Platform,
    /// The platform's own id. Only unique together with `platform`.
    pub id: String,
    pub name: String,
    /// The address of its picture.
    pub picture: Option<String>,
    pub creator: Option<String>,
    pub about: Option<String>,
    pub tags: Vec<String>,
    /// How many people fit in one instance.
    pub capacity: Option<u32>,
    /// How many people are in the world right now. `None` when the platform
    /// did not say, which is not the same as nobody.
    pub people: Option<u32>,
    /// When anyone could first visit it, and when it last changed.
    pub published: Option<SystemTime>,
    pub updated: Option<SystemTime>,
    pub rooms: Vec<Room>,
    /// It has more than these, but VRX did not look at them.
    pub has_more_rooms: bool,
}

/// What the user thinks of a world.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum Rating {
    Like,
    Dislike,
}

/// Whether a stranger can walk into an instance right now.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum Door {
    /// The platform has not been asked yet, or did not say.
    Unknown,
    Open,
    Full,
    /// Closed, or only for some people.
    Shut,
}

/// One instance of a world.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Room {
    pub id: String,
    pub access: InstanceAccess,
    pub door: Door,
    pub people: Option<u32>,
    /// How many people fit in, when that is not the same for the whole world.
    pub capacity: Option<u32>,
    /// What whoever opened it called it.
    pub title: Option<String>,
    pub about: Option<String>,
    /// The group it belongs to, as far as the platform says it with the room.
    pub group: Option<Mark>,
    /// A BCP-47 tag, as in [`crate::find_tag`].
    pub language: Option<String>,
    pub vibes: Vec<String>,
    pub region: Option<String>,
}
