//! The favorites that the user has in a game. The platform keeps them, so they are
//! something else than the stars given in VRX.

use std::collections::{BTreeMap, BTreeSet};

use crate::World;

#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub enum FavoriteKind {
    Friend,
    World,
}

/// A group that the user can put favorites of one kind in.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct FavoriteGroup {
    pub kind: FavoriteKind,
    /// The platform's own id, which nobody sees.
    pub id: String,
    /// `None` when the user gave it none.
    pub name: Option<String>,
    /// How many fit in. `None` when the platform sets no limit.
    pub holds: Option<u32>,
}

/// That somebody or something is in a group.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct InGroup {
    pub group: String,
    /// What the platform itself calls this one favorite, when it says so.
    pub entry: Option<String>,
}

/// The groups of an account, and which friends are in them.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Favorites {
    /// A favorite is in one group at a time.
    pub one_group_each: bool,
    /// In the platform's own order.
    pub groups: Vec<FavoriteGroup>,
    /// The kinds of which the platform has more groups than are here.
    pub has_more: BTreeSet<FavoriteKind>,
    /// By the ids of friends. Empty on a platform whose list of friends says it, as
    /// [`Friend::favorite_groups`](crate::Friend::favorite_groups).
    pub friends: BTreeMap<String, Vec<InGroup>>,
}

impl Favorites {
    pub fn of(&self, kind: FavoriteKind) -> impl Iterator<Item = &FavoriteGroup> {
        self.groups.iter().filter(move |group| group.kind == kind)
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct FavoriteWorld {
    pub world: World,
    pub groups: Vec<InGroup>,
}

/// The worlds in the groups, in the platform's own order.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct FavoriteWorlds {
    pub worlds: Vec<FavoriteWorld>,
    /// Where more of them are, of which the platform does not say which worlds they are.
    /// They may be gone.
    pub unknown: Vec<InGroup>,
    /// Nothing says that there are others.
    pub is_all: bool,
}

/// One favorite that goes into a group, or out of it.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct FavoriteChange {
    pub kind: FavoriteKind,
    /// The id of the friend or the world.
    pub id: String,
    /// The id of the group.
    pub group: String,
    pub goes_in: bool,
    /// The groups it is in now, as far as VRX knows.
    pub now: Vec<InGroup>,
}
