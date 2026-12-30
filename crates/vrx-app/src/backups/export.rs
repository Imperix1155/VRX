//! The user's friends, notes and favorites in a file that other programs can read.
//!
//! Only what VRX has already is in it, of the accounts that are signed in. It says
//! nothing about who those accounts are, and nobody is asked for more.

use std::collections::BTreeMap;

use serde::Serialize;
use vrx_core::{FavoriteKind, Feature, Platform};
use vrx_ui::Ui;

use crate::{asks::Answer, data::Key, favorites, linked::Kept, settings::Personal, store::Store};

/// Goes up when the file is put together in another way. The VRX before this one
/// wrote 1.
const FORMAT: u32 = 2;

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
struct OnePerson {
    id: String,
    /// `None` for somebody who is not in the list of friends, or not anymore.
    name: Option<String>,
    favorite: bool,
    /// The groups of favorites they are in, in the game, as far as VRX has read them.
    favorite_groups: Vec<String>,
    note: String,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
struct OneWorld {
    id: String,
    /// `None` when the platform did not say it.
    name: Option<String>,
    /// It has a star in VRX. The others are only in a group in the game.
    favorite: bool,
    favorite_groups: Vec<String>,
}

/// Whether the groups in the game are in the file.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
enum InGame {
    Included,
    /// The user does not want them.
    Off,
    /// The platform has none, or VRX has not read all of them.
    Unavailable,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
struct OnePlatform {
    friends_list_loaded: bool,
    game_favorites: InGame,
    friends: Vec<OnePerson>,
    favorite_worlds: Vec<OneWorld>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
struct OneAccount {
    platform: &'static str,
    id: String,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
struct OneLink {
    name: Option<String>,
    accounts: Vec<OneAccount>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Everything {
    app: &'static str,
    format: u32,
    exported_at: String,
    platforms: BTreeMap<&'static str, OnePlatform>,
    linked_friends: Vec<OneLink>,
}

/// How much is in the file.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct Counts {
    pub friends: usize,
    pub notes: usize,
    pub favorites: usize,
    /// Where the user wants the ones in the game in it, and VRX has not got them all. With
    /// `true`, it has read them, and there are more than it reads.
    pub lacks_favorites: [Option<(Platform, bool)>; Platform::ALL.len()],
    /// Where the list of friends is not here, so that nobody is in the file but those with
    /// a note or a star, or only a part of it is, and then `true`.
    pub lacks_friends: [Option<(Platform, bool)>; Platform::ALL.len()],
}

/// Why there is nothing to write.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum NotYet {
    SignedOut,
    /// No list of friends is here so far.
    Loading,
}

/// Whether a list of friends is there, maybe not all of it.
fn has_list(store: &Store, platform: Platform) -> bool {
    matches!(store.links.list(platform), Some(Answer::Here(_)))
}

/// Whether VRX has read the favorites in the game, maybe not all of them.
fn has_favorites(store: &Store, platform: Platform) -> bool {
    let kinds = [FavoriteKind::Friend, FavoriteKind::World];
    kinds.iter().all(|kind| {
        let answer = favorites::answer(store, platform, *kind);
        matches!(answer, Some(Answer::Here(_)))
    })
}

fn platform(store: &Store, platform: Platform, mine: &Personal, ui: &Ui) -> OnePlatform {
    let friends = store.data.friends();
    let mut everyone = favorites::everyone(&store.data, platform);
    if !store.settings.game_favorites {
        everyone.retain(|key| friends.contains_key(key));
    }
    // Notes and stars can be about somebody who is no friend anymore.
    everyone.extend(mine.notes.keys().chain(&mine.starred).cloned());
    let people = everyone.iter().filter_map(|key| {
        let (_, id) = key.split()?;
        let friend = friends.get(key);
        let Kept {
            note, is_starred, ..
        } = store.kept(key);
        Some(OnePerson {
            id: id.to_owned(),
            name: friend.map(|friend| friend.name.clone()),
            favorite: is_starred,
            favorite_groups: favorites::group_names(store, FavoriteKind::Friend, key, ui),
            note,
        })
    });
    let mut friends: Vec<OnePerson> = people.collect();
    // Whoever has no name goes last.
    friends.sort_by_cached_key(|one| {
        let name = one.name.as_ref().map(|name| name.to_lowercase());
        (name.is_none(), name, one.id.clone())
    });
    let worlds = favorites::worlds(platform, store).into_iter();
    let worlds = worlds.filter_map(|(key, world)| {
        let (_, id) = key.split()?;
        Some(OneWorld {
            id: id.to_owned(),
            name: Some(world.name).filter(|name| !name.is_empty()),
            favorite: mine.favorite_worlds.contains_key(&key),
            favorite_groups: favorites::group_names(store, FavoriteKind::World, &key, ui),
        })
    });
    let lacks_some = store.data.favorites().lacks_some(platform);
    let game_favorites = if !store.settings.game_favorites {
        InGame::Off
    } else if has_favorites(store, platform) && !lacks_some {
        InGame::Included
    } else {
        InGame::Unavailable
    };
    OnePlatform {
        friends_list_loaded: has_list(store, platform) && !store.links.lacks_some(platform),
        game_favorites,
        friends,
        favorite_worlds: worlds.collect(),
    }
}

/// Puts the file together.
pub fn write(store: &Store, ui: &Ui) -> Result<(String, Counts), NotYet> {
    let signed_in = Platform::ALL.iter().filter_map(|one| {
        let owner = store.links.owner(*one)?;
        let mine = store.personal(&owner.key()).cloned().unwrap_or_default();
        Some((one.info().name, platform(store, *one, &mine, ui)))
    });
    let platforms: BTreeMap<_, _> = signed_in.collect();
    if platforms.is_empty() {
        return Err(NotYet::SignedOut);
    }
    if !Platform::ALL.iter().any(|one| has_list(store, *one)) {
        return Err(NotYet::Loading);
    }
    // Only accounts that are signed in now, as with everything else in here.
    let links = store.data.everyone_linked().iter().map(|linked| {
        let accounts = linked.friends().filter_map(Key::split);
        OneLink {
            name: linked.name.clone(),
            accounts: accounts
                .map(|(platform, id)| OneAccount {
                    platform: platform.info().name,
                    id: id.to_owned(),
                })
                .collect(),
        }
    });
    let mut counts = Counts::default();
    let lacks = counts.lacks_friends.iter_mut();
    let lacks = lacks.zip(&mut counts.lacks_favorites);
    for (platform, (lacks_friends, lacks_favorites)) in Platform::ALL.iter().zip(lacks) {
        let Some(one) = platforms.get(platform.info().name) else {
            continue;
        };
        *lacks_friends =
            (!one.friends_list_loaded).then(|| (*platform, has_list(store, *platform)));
        let is_favorite = |one: &&OnePerson| one.favorite || !one.favorite_groups.is_empty();
        counts.friends += one.friends.iter().filter(|one| one.name.is_some()).count();
        counts.notes += one
            .friends
            .iter()
            .filter(|one| !one.note.is_empty())
            .count();
        counts.favorites += one.friends.iter().filter(is_favorite).count();
        counts.favorites += one.favorite_worlds.len();
        let lacks_some =
            platform.supports(Feature::Favorites) && one.game_favorites == InGame::Unavailable;
        *lacks_favorites = lacks_some.then(|| (*platform, has_favorites(store, *platform)));
    }
    let all = Everything {
        app: "VRX",
        format: FORMAT,
        exported_at: jiff::Timestamp::now().to_string(),
        platforms,
        linked_friends: links.collect(),
    };
    Ok((
        serde_json::to_string_pretty(&all).unwrap_or_default(),
        counts,
    ))
}
