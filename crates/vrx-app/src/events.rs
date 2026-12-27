//! One thing a friend did, as a row. The Activity page and a friend's history
//! show the same one.

use serde::{Deserialize, Serialize};
use vrx_core::{Event, Happening, folded};
use vrx_ui::{
    Ui,
    kit::*,
    labels::{Words, fill, words},
};

use crate::{
    data::{Data, Entry, Key},
    history::Names,
    people::friend_avatar,
    store::Store,
    words::ago,
};

const ONLINE: Words = words("Came online", "オンラインになりました");
const ONLINE_IN: Words = words("Came online in {}", "{}でオンラインになりました");
const OFFLINE: Words = words("Went offline", "オフラインになりました");
const WORLD: Words = words("Joined {}", "{}に参加しました");
const A_WORLD: Words = words("Joined a world", "ワールドに移動しました");
const RENAMED: Words = words("Was called {}", "以前の名前：{}");
const ADDED: Words = words("Is now your friend", "フレンドになりました");
const REMOVED: Words = words("Is no longer your friend", "フレンドではなくなりました");

/// What the Activity page can be narrowed to.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub enum Kind {
    All,
    Online,
    Worlds,
    Offline,
    Friends,
    /// The rooms the user was in themselves.
    Rooms,
}

impl Kind {
    pub const ALL: [Self; 6] = [
        Self::All,
        Self::Online,
        Self::Worlds,
        Self::Offline,
        Self::Friends,
        Self::Rooms,
    ];

    pub const fn label(self) -> Words {
        match self {
            Self::All => words("All", "すべて"),
            Self::Online => words("Online", "オンライン"),
            Self::Worlds => words("Worlds", "ワールド"),
            Self::Offline => words("Offline", "オフライン"),
            Self::Friends => words("Friends list", "フレンドリスト"),
            Self::Rooms => words("Instances", "インスタンス"),
        }
    }

    pub const fn has(self, what: &Happening) -> bool {
        match what {
            Happening::Online(_) => matches!(self, Self::All | Self::Online),
            Happening::World(_) => matches!(self, Self::All | Self::Worlds),
            Happening::Offline => matches!(self, Self::All | Self::Offline),
            Happening::Renamed(_) | Happening::Added | Happening::Removed => {
                matches!(self, Self::All | Self::Friends)
            }
        }
    }
}

/// What happened, in words.
pub fn happened(ui: &Ui, what: &Happening) -> String {
    let say = |words: Words| ui.say(words);
    match what {
        Happening::Online(Some(visit)) if !visit.world.is_empty() => {
            fill(say(ONLINE_IN), &visit.world)
        }
        Happening::Online(_) => say(ONLINE).to_owned(),
        Happening::Offline => say(OFFLINE).to_owned(),
        Happening::World(visit) if visit.world.is_empty() => say(A_WORLD).to_owned(),
        Happening::World(visit) => fill(say(WORLD), &visit.world),
        Happening::Renamed(before) => fill(say(RENAMED), before),
        Happening::Added => say(ADDED).to_owned(),
        Happening::Removed => say(REMOVED).to_owned(),
    }
}

/// Words to look for in what friends did.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Sought {
    words: Vec<String>,
    names: Names,
}

/// What friends are called or were, besides what the file knows: the names that the user
/// picked, and those that changed since VRX started.
pub fn other_names(data: &Data) -> Names {
    let mut names = Names::new();
    for (key, name) in data.picked_names() {
        names.entry(key).or_default().insert(name);
    }
    for Entry { event, .. } in &data.events {
        if let Happening::Renamed(before) = &event.what {
            let key = Key::new(event.platform, &event.friend_id);
            let both = [before, &event.name].map(String::clone);
            names.entry(key).or_default().extend(both);
        }
    }
    names
}

impl Sought {
    pub fn new(typed: &str, data: &Data) -> Self {
        let words = folded(typed);
        let words: Vec<_> = words.split_whitespace().map(str::to_owned).collect();
        let names = if words.is_empty() {
            Names::new()
        } else {
            other_names(data)
        };
        Self { words, names }
    }

    pub const fn is_nothing(&self) -> bool {
        self.words.is_empty()
    }

    /// Whether every word is in a name of whoever did it, now or before, in the world's
    /// name or in the platform's. `on_file` is what the file knows about names.
    pub fn is_in(&self, event: &Event, on_file: &Names) -> bool {
        if self.is_nothing() {
            return true;
        }
        let key = Key::new(event.platform, &event.friend_id);
        let names = [&self.names, on_file].into_iter();
        let names = names.filter_map(|names| names.get(&key)).flatten();
        let info = event.platform.info();
        let about = match &event.what {
            Happening::Online(Some(visit)) | Happening::World(visit) => &visit.world,
            Happening::Renamed(before) => before,
            Happening::Online(None)
            | Happening::Offline
            | Happening::Added
            | Happening::Removed => "",
        };
        let row = [&event.name, about, info.name, info.acronym].into_iter();
        let row: Vec<&str> = row.chain(names.map(String::as_str)).collect();
        let row = folded(&row.join(" "));
        self.words.iter().all(|word| row.contains(word))
    }
}

/// What VRX calls whoever did it.
pub fn event_name<'a>(event: &'a Event, store: &'a Store) -> &'a str {
    let key = Key::new(event.platform, &event.friend_id);
    store.data.name_of(&key, &event.name)
}

/// Whoever did it, with their status when they are still a friend.
pub fn event_avatar(event: &Event, store: &Store) -> Avatar {
    let key = Key::new(event.platform, &event.friend_id);
    match store.data.friend(&key) {
        Some(friend) => friend_avatar(friend, store),
        None => person(event.name.clone()),
    }
}

pub fn event_row(event: &Event, ui: &Ui, store: &Store) -> FriendRow {
    friend_row(
        event_avatar(event, store),
        event_name(event, store).to_owned(),
        event.platform,
    )
    .detail(happened(ui, &event.what))
    .when(ago(ui, event.at))
}

#[cfg(test)]
mod tests {
    use std::time::SystemTime;

    use vrx_core::{Platform, Visit};

    use super::*;
    use crate::sample::sample;

    #[test]
    fn a_search_finds_names_worlds_and_platforms() {
        let platform = Platform::ALL[0];
        let who = Key::new(platform, "someone");
        let did = |name: &str, what| Event {
            platform,
            friend_id: "someone".into(),
            name: name.into(),
            what,
            at: SystemTime::now(),
        };
        let called = |name: &str| Names::from([(who.clone(), [name.to_owned()].into())]);
        let harbor = Visit {
            world_id: String::new(),
            world: "Harbor ΚΟΣΜΟΣ".into(),
        };
        let mut data = Data::default();
        let renamed = did("Mimi", Happening::Renamed("Mica".into()));
        data.note(vec![Entry {
            id: 1,
            event: renamed.clone(),
            nameless: None,
        }]);
        let finds = |typed: &str, event: &Event| {
            let sought = Sought::new(typed, &data);
            sought.is_in(event, &called("Ünal"))
        };
        let joined = did("Mica", Happening::World(harbor));
        let acronym = platform.info().acronym;
        // Now or before, whether VRX or only the file knows it.
        for typed in ["", "mica", "HARB", "ΚΟΣ", "mimi harbor", "ünal", acronym] {
            assert!(finds(typed, &joined), "{typed}");
        }
        assert!(!finds("mica garden", &joined));
        assert!(finds("mica", &renamed));
        // What every row says is no name, however short the name is.
        for typed in ["joined", "lin", "オンライン"] {
            for what in [Happening::Online(None), Happening::Offline] {
                assert!(!finds(typed, &did("Mica", what)), "{typed}");
            }
            assert!(!finds(typed, &joined), "{typed}");
        }
    }

    #[test]
    fn every_happening_has_one_kind_besides_all() {
        let sample = sample().unwrap();
        assert!(!sample.events.is_empty());
        for event in &sample.events {
            assert!(Kind::All.has(&event.what));
            let kinds = Kind::ALL[1..].iter().filter(|one| one.has(&event.what));
            assert_eq!(kinds.count(), 1);
        }
    }
}
