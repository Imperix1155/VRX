//! The favorites that the user has in a game, beside the stars they give in VRX, and the
//! button that has both.
//!
//! VRX reads them once after signing in, when something on screen needs them. From then
//! on it only follows what the user changes here, until they press Refresh.

use std::{
    collections::{BTreeMap, BTreeSet, HashMap},
    rc::Rc,
};

use gpui::{AnyElement, App, IntoElement, ParentElement};
use vrx_core::{FavoriteGroup, FavoriteKind, Favorites, Feature, InGroup, Person, Platform};
use vrx_ui::{
    Ui,
    kit::*,
    labels::{Words, fill, words},
    tokens::ControlSize,
};

use crate::{
    acts::Acts,
    asks::{Answer, Asks, Question},
    data::{Data, Key, Named},
    pages::say_not_again,
    store::{Choosing, Store},
    words::TRY_AGAIN,
};

const FAVORITE: Words = words("Favorite", "お気に入り");
const STAR: Words = words(
    "Star in VRX (this PC only)",
    "VRX で星を付ける（この PC のみ）",
);
const OF: Words = words("Favorites for {}", "{} のお気に入り");
const OF_STARRED: Words = words("Favorites for {}, starred", "{} のお気に入り（星付き）");
const IN_GAME: Words = words("{} favorites", "{} のお気に入り");
const NAMELESS: Words = words("Group {}", "グループ {}");
const LOADING: Words = words("Loading your {}…", "{}を読み込み中…");
const NOT_LOADED: Words = words("Couldn’t load your {}.", "{}を読み込めませんでした。");
const NO_GROUPS: Words = words(
    "No groups yet. Make one in the game, then check back.",
    "グループがまだありません。ゲームで作成してから、もう一度開いてください。",
);
const ONE_GROUP: Words = words(
    "{} keeps a favorite in one group. To move it, take it out of this one first.",
    "{} ではお気に入りは 1 つのグループにだけ入ります。移すには、先にいまのグループから\
     外してください。",
);
const NOT_ALL: Words = words(
    "VRX only shows the first {} groups.",
    "VRX に表示されるのは最初の {} グループだけです。",
);
const NOT_KNOWN: Words = words(
    "VRX doesn’t know all of your {} favorites, so this world may already be in a group.",
    "VRX は {} のお気に入りをすべて読み込めていないため、このワールドはすでにグループに\
     入っている可能性があります。",
);

/// What VRX knows about the favorites on each platform.
#[derive(Default)]
pub struct GameFavorites {
    read: BTreeMap<Platform, Favorites>,
    worlds: BTreeMap<Platform, GameWorlds>,
}

/// The worlds that are in a group on one platform.
pub struct GameWorlds {
    /// In the platform's order.
    pub known: Vec<(Key, Vec<InGroup>)>,
    /// Where others are that the platform does not say more about.
    pub unknown: Vec<InGroup>,
    /// Nothing says that there are more than these.
    pub is_all: bool,
}

/// Nobody asked yet.
impl Default for GameWorlds {
    fn default() -> Self {
        Self {
            known: Vec::new(),
            unknown: Vec::new(),
            is_all: true,
        }
    }
}

impl GameFavorites {
    pub fn read(&mut self, platform: Platform, favorites: Favorites) {
        let before = self.world_groups(platform);
        self.read.insert(platform, favorites);
        // Whatever was in a group that is gone now is not in it anymore.
        let after = self.world_groups(platform);
        let is_gone = |one: &InGroup| before.contains(&one.group) && !after.contains(&one.group);
        let worlds = self.worlds.entry(platform).or_default();
        worlds.unknown.retain(|one| !is_gone(one));
        worlds.known.retain_mut(|(_, groups)| {
            groups.retain(|one| !is_gone(one));
            !groups.is_empty()
        });
    }

    pub fn read_worlds(&mut self, platform: Platform, mut worlds: GameWorlds) {
        // A platform cannot always tell whether another one comes. None does when no more
        // fit in.
        let groups = self.groups(platform, FavoriteKind::World);
        let fit: Option<u32> = groups.into_iter().flatten().map(|it| it.holds).sum();
        let known = worlds.known.iter().map(|(_, groups)| groups.len());
        let there = known.sum::<usize>() + worlds.unknown.len();
        worlds.is_all |= fit.is_some_and(|fit| there >= fit as usize);
        self.worlds.insert(platform, worlds);
    }

    pub fn forget(&mut self, platform: Platform) {
        self.read.remove(&platform);
        self.worlds.remove(&platform);
    }

    /// The groups of one kind. `None` until VRX has read them.
    fn groups(
        &self,
        platform: Platform,
        kind: FavoriteKind,
    ) -> Option<impl Iterator<Item = &FavoriteGroup>> {
        Some(self.read.get(&platform)?.of(kind))
    }

    /// Whether the platform has more groups of a kind than VRX shows.
    pub fn has_more(&self, platform: Platform, kind: FavoriteKind) -> bool {
        let read = self.read.get(&platform);
        read.is_some_and(|read| read.has_more.contains(&kind))
    }

    /// Whether more worlds are in the groups than VRX has read, any world at all.
    fn has_more_worlds(&self, platform: Platform) -> bool {
        let worlds = self.worlds.get(&platform);
        worlds.is_some_and(|worlds| !worlds.is_all)
    }

    /// Whether the groups on the platform have more in them than VRX has read. One that is
    /// gone does not count, because nobody can say which one it was.
    pub fn lacks_some(&self, platform: Platform) -> bool {
        let kinds = [FavoriteKind::Friend, FavoriteKind::World];
        let has_more_groups = kinds.iter().any(|kind| self.has_more(platform, *kind));
        has_more_groups || self.has_more_worlds(platform)
    }

    /// Whether more worlds are in the groups than VRX has read, or some that nobody can
    /// show.
    pub fn lacks_worlds(&self, platform: Platform) -> bool {
        let worlds = self.worlds.get(&platform);
        let some_are_gone = worlds.is_some_and(|worlds| !worlds.unknown.is_empty());
        some_are_gone || self.has_more_worlds(platform)
    }

    /// The groups that worlds can be in, by their ids.
    pub fn world_groups(&self, platform: Platform) -> Vec<String> {
        let groups = self.groups(platform, FavoriteKind::World);
        let groups = groups.into_iter().flatten();
        groups.map(|group| group.id.clone()).collect()
    }
}

/// Which groups a friend or a world is in, as far as VRX knows. One that the user
/// deleted does not count.
pub fn now(data: &Data, kind: FavoriteKind, what: &Key) -> Vec<InGroup> {
    let Some((platform, id)) = what.split() else {
        return Vec::new();
    };
    let favorites = data.favorites();
    let mut all = match kind {
        FavoriteKind::Friend => {
            let friend = data.friend(what);
            let listed = friend.and_then(|friend| friend.favorite_groups.as_ref());
            match listed {
                Some(groups) => {
                    let group = |group: &String| InGroup {
                        group: group.clone(),
                        entry: None,
                    };
                    groups.iter().map(group).collect()
                }
                None => {
                    let read = favorites.read.get(&platform);
                    let groups = read.and_then(|read| read.friends.get(id));
                    groups.cloned().unwrap_or_default()
                }
            }
        }
        FavoriteKind::World => {
            let worlds = favorites.worlds.get(&platform);
            let mut worlds = worlds.into_iter().flat_map(|worlds| &worlds.known);
            let world = worlds.find(|(key, _)| key == what);
            world.map(|(_, groups)| groups.clone()).unwrap_or_default()
        }
    };
    if let Some(groups) = favorites.groups(platform, kind) {
        let known: Vec<&str> = groups.map(|group| group.id.as_str()).collect();
        all.retain(|one| known.contains(&one.group.as_str()));
    }
    all
}

/// Takes in which groups a friend or a world is in from now on.
pub fn put(data: &mut Data, kind: FavoriteKind, what: &Key, groups: Vec<InGroup>) {
    let Some((platform, id)) = what.split() else {
        return;
    };
    match kind {
        FavoriteKind::Friend => {
            let friend = data.friends_mut().get_mut(what);
            let listed = friend.and_then(|friend| friend.favorite_groups.as_mut());
            if let Some(listed) = listed {
                *listed = groups.into_iter().map(|one| one.group).collect();
            } else if let Some(read) = data.favorites_mut().read.get_mut(&platform) {
                read.friends.remove(id);
                if !groups.is_empty() {
                    read.friends.insert(id.to_owned(), groups);
                }
            }
        }
        FavoriteKind::World => {
            let worlds = &mut data.favorites_mut().worlds;
            let worlds = &mut worlds.entry(platform).or_default().known;
            let place = worlds.iter().position(|(key, _)| key == what);
            match place {
                Some(place) if groups.is_empty() => {
                    worlds.remove(place);
                }
                Some(place) => worlds[place].1 = groups,
                None if groups.is_empty() => {}
                None => worlds.insert(0, (what.clone(), groups)),
            }
        }
    }
}

/// Every friend on a platform, and whoever is in a group there without being in the
/// list of friends. That can have gaps.
pub fn everyone(data: &Data, platform: Platform) -> BTreeSet<Key> {
    let friends = data.friends().keys().filter(|key| key.is_on(platform));
    let read = data.favorites().read.get(&platform);
    let in_groups = read.into_iter().flat_map(|read| read.friends.keys());
    let in_groups = in_groups.map(|id| Key::new(platform, id));
    friends.cloned().chain(in_groups).collect()
}

/// How many are in each group.
fn counts(data: &Data, platform: Platform, kind: FavoriteKind) -> HashMap<String, u32> {
    let mut counts: HashMap<String, u32> = HashMap::new();
    let mut count = |groups: Vec<InGroup>| {
        for one in groups {
            *counts.entry(one.group).or_default() += 1;
        }
    };
    match kind {
        FavoriteKind::Friend => {
            let friends = everyone(data, platform).into_iter();
            friends.for_each(|key| count(now(data, kind, &key)));
        }
        FavoriteKind::World => {
            if let Some(worlds) = data.favorites().worlds.get(&platform) {
                worlds
                    .known
                    .iter()
                    .for_each(|(_, groups)| count(groups.clone()));
                count(worlds.unknown.clone());
            }
        }
    }
    counts
}

/// The first group that somebody is in, for a list where each friend is once. Whoever is
/// in the game goes by the account that is.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub struct FirstGroup {
    /// Where in [`Platform::ALL`] it is.
    platform: usize,
    /// Which one it is in the user's own order. `None` until VRX has read them.
    group: Option<usize>,
}

impl FirstGroup {
    pub fn of(person: &Person, data: &Data) -> Option<Self> {
        let mut accounts: Vec<_> = person.accounts().iter().collect();
        accounts.sort_by_key(|one| one.presence != vrx_core::Presence::InGame);
        accounts.into_iter().find_map(|one| {
            let platform = one.platform;
            let in_groups = now(data, FavoriteKind::Friend, &Key::of(one));
            let groups = data.favorites().groups(platform, FavoriteKind::Friend);
            let is_in = |group: &FavoriteGroup| in_groups.iter().any(|it| it.group == group.id);
            let group = match groups {
                Some(mut groups) => Some(groups.position(is_in)?),
                None if in_groups.is_empty() => return None,
                None => None,
            };
            let mut all = Platform::ALL.iter();
            let platform = all.position(|it| *it == platform)?;
            Some(Self { platform, group })
        })
    }

    fn group(self, platform: Platform, data: &Data) -> Option<(usize, &FavoriteGroup)> {
        let mut groups = data.favorites().groups(platform, FavoriteKind::Friend)?;
        let place = self.group?;
        Some((place, groups.nth(place)?))
    }

    /// What the settings call it. It stays the same when the user moves or renames it.
    pub fn key(self, data: &Data) -> String {
        let Some(&platform) = Platform::ALL.get(self.platform) else {
            return String::new();
        };
        let group = self.group(platform, data);
        let id = group.map_or("", |(_, group)| &group.id);
        format!("{platform:?} {id}")
    }

    pub fn name(self, data: &Data, ui: &Ui) -> String {
        let Some(&platform) = Platform::ALL.get(self.platform) else {
            return String::new();
        };
        let Some((place, group)) = self.group(platform, data) else {
            return fill(ui.say(IN_GAME), platform.info().name);
        };
        let name = group_name(group, place, ui);
        // With one platform on, saying which would say nothing.
        if ui.platforms.is_mono() {
            name
        } else {
            format!("{name} · {}", platform.info().acronym)
        }
    }
}

fn group_name(group: &FavoriteGroup, place: usize, ui: &Ui) -> String {
    let name = group.name.clone();
    name.unwrap_or_else(|| fill(ui.say(NAMELESS), place + 1))
}

/// The names of the groups that a friend or a world is in, for the export. None when the
/// user does not want them.
pub fn group_names(store: &Store, kind: FavoriteKind, what: &Key, ui: &Ui) -> Vec<String> {
    let data = &store.data;
    let Some((platform, _)) = what.split().filter(|_| store.settings.game_favorites) else {
        return Vec::new();
    };
    let in_groups = now(data, kind, what);
    let groups = data.favorites().groups(platform, kind);
    let groups = groups.into_iter().flatten().enumerate();
    let is_in = |group: &FavoriteGroup| in_groups.iter().any(|it| it.group == group.id);
    let groups = groups.filter(|(_, group)| is_in(group));
    groups
        .map(|(place, group)| group_name(group, place, ui))
        .collect()
}

/// Whether somebody is a favorite in a game.
pub fn is_in_a_group(person: &Person, data: &Data) -> bool {
    let mut accounts = person.accounts().iter();
    accounts.any(|one| !now(data, FavoriteKind::Friend, &Key::of(one)).is_empty())
}

/// The same, or whether they have a star in VRX.
pub fn is_favorite(person: &Person, store: &Store) -> bool {
    store.is_starred(&Key::of(person.main()))
        || store.settings.game_favorites && is_in_a_group(person, &store.data)
}

/// What VRX has to ask a platform to know the favorites of one kind, the one that says
/// what is in the groups last. Nothing when the user does not want them.
pub fn questions(store: &Store, platform: Platform, kind: FavoriteKind) -> Vec<Question> {
    let is_in = store.links.list(platform).is_some();
    if !store.settings.game_favorites || !platform.supports(Feature::Favorites) || !is_in {
        return Vec::new();
    }
    let has_worlds = match kind {
        FavoriteKind::Friend => false,
        FavoriteKind::World => !store.data.favorites().world_groups(platform).is_empty(),
    };
    let worlds = has_worlds.then_some(Question::FavoriteWorlds);
    std::iter::once(Question::Favorites).chain(worlds).collect()
}

/// How it stands with them. `None` when the user does not want them.
pub fn answer(store: &Store, platform: Platform, kind: FavoriteKind) -> Option<Answer> {
    let questions = questions(store, platform, kind);
    let answers = questions.iter();
    let answers = answers.map(|question| store.asks.answer(platform, question));
    answers.reduce(|first, then| match (first, then) {
        (Answer::Loading | Answer::Failed(_), _) => first,
        (Answer::Here(trouble), Answer::Here(None)) => Answer::Here(trouble),
        (Answer::Here(_), _) => then,
    })
}

/// The user's favorite worlds on a platform: whatever has a star in VRX by name, then
/// the rest of the ones in the game. Not every one of those has a name.
pub fn worlds(platform: Platform, store: &Store) -> Vec<(Key, Named)> {
    let mine = store.links.owner(platform);
    let mine = mine.and_then(|owner| store.personal(&owner.key()));
    let starred = mine.map(|mine| &mine.favorite_worlds);
    let starred = starred.into_iter().flatten();
    let mut all: Vec<_> = starred
        .map(|(key, world)| (key.clone(), world.clone()))
        .collect();
    all.sort_by_cached_key(|(_, world)| world.name.to_lowercase());
    if !store.settings.game_favorites {
        return all;
    }
    let data = &store.data;
    let in_game = data.favorites().worlds.get(&platform);
    for (key, _) in in_game.into_iter().flat_map(|worlds| &worlds.known) {
        if all.iter().any(|(other, _)| other == key) {
            continue;
        }
        let world = Named {
            name: data.world_name(key).unwrap_or_default().to_owned(),
            picture: data.world_picture(key).map(str::to_owned),
        };
        all.push((key.clone(), world));
    }
    all
}

/// What the star of some details is about: a friend with all of their accounts, or a
/// world.
pub struct About<'a> {
    pub kind: FavoriteKind,
    pub name: &'a str,
    pub accounts: Vec<Key>,
    /// In VRX.
    pub is_starred: bool,
    /// What the star says when there is nothing else to choose.
    pub words: Words,
    /// How many buttons come after it.
    pub followed_by: u8,
}

/// The star, which gives one in VRX. With favorites in a game, too, it opens a menu with
/// both.
pub fn star(about: &About<'_>, toggle: Rc<dyn Fn(&mut App)>, ui: &Ui, store: &Store) -> AnyElement {
    let games = about.accounts.iter().filter_map(|key| {
        let (platform, _) = key.split()?;
        Some((key, platform, answer(store, platform, about.kind)?))
    });
    let games: Vec<_> = games.collect();
    if games.is_empty() {
        let star = star_button("star", about.is_starred, ui.say(about.words));
        return star.on_press(move |_, _, cx| toggle(cx)).into_any_element();
    }
    let is_in = |(key, ..): &(&Key, _, _)| !now(&store.data, about.kind, key).is_empty();
    let is_gold = about.is_starred || games.iter().any(is_in);
    let words = if is_gold { OF_STARRED } else { OF };
    let is_open = store.choosing == Some(Choosing::Favorites);
    let star = star_button("star", is_gold, fill(ui.say(words), about.name))
        .opens_menu(is_open)
        .on_press(|_, _, cx| Store::choose(cx, Some(Choosing::Favorites)));
    let menu = settings_menu(star, is_open, |_, cx| Store::choose(cx, None))
        .followed_by(about.followed_by);
    if !is_open {
        return menu.into_any_element();
    }
    let own = menu_item("star-in-vrx", ui.say(STAR), move |_, _, cx| toggle(cx));
    let own = own.chosen(about.is_starred);
    let games = games.into_iter();
    let games =
        games.map(|(key, platform, answer)| game(about.kind, key, platform, answer, ui, store));
    menu.child(group(ui.say(FAVORITE)).child(own))
        .children(games)
        .into_any_element()
}

/// The groups on one platform, or how it stands with them.
fn game(
    kind: FavoriteKind,
    what: &Key,
    platform: Platform,
    answer: Answer,
    ui: &Ui,
    store: &Store,
) -> Section {
    let name = platform.info().name;
    let title = fill(ui.say(IN_GAME), name);
    let section = group(title.clone());
    match answer {
        Answer::Loading => return section.child(note(fill(ui.say(LOADING), title))),
        Answer::Failed(_) => {
            let again = button(format!("again {what}"), ui.say(TRY_AGAIN))
                .sized(ControlSize::Small)
                .on_press(move |_, _, cx| try_again(cx, platform, kind));
            return section.child(warning(fill(ui.say(NOT_LOADED), title)).child(again));
        }
        Answer::Here(_) => {}
    }
    let data = &store.data;
    let Some(read) = data.favorites().read.get(&platform) else {
        return section;
    };
    let in_groups = now(data, kind, what);
    let is_busy = store.acts.is_moving(what);
    let counts = counts(data, platform, kind);
    let is_in_part = kind == FavoriteKind::World && data.favorites().has_more_worlds(platform);
    let is_settled = read.one_group_each && !in_groups.is_empty();
    let items = read.of(kind).enumerate().map(|(place, group)| {
        let is_in = in_groups.iter().any(|it| it.group == group.id);
        let count = counts.get(&group.id).copied().unwrap_or_default();
        let is_full = group.holds.is_some_and(|holds| count >= holds);
        let (what, id) = (what.clone(), group.id.clone());
        let item = menu_item(
            format!("group {what} {id}"),
            group_name(group, place, ui),
            move |_, _, cx| Acts::favorite(cx, kind, what.clone(), id.clone(), !is_in),
        );
        let item = item
            .chosen(is_in)
            .off(is_busy || !is_in && (is_full || is_settled));
        // There can be more in it than VRX counts, unless it is full.
        if is_in_part && !is_full {
            return item;
        }
        item.detail(match group.holds {
            Some(holds) => format!("{count}/{holds}"),
            None => count.to_string(),
        })
    });
    let items: Vec<_> = items.collect();
    if items.is_empty() {
        return section.child(note(ui.say(NO_GROUPS)));
    }
    let explains = is_settled && items.len() > 1;
    let explains = explains.then(|| note(fill(ui.say(ONE_GROUP), name)));
    let not_known = is_in_part && !is_settled;
    let not_known = not_known.then(|| note(fill(ui.say(NOT_KNOWN), name)).spoken());
    let has_more = data.favorites().has_more(platform, kind);
    let not_all = has_more.then(|| note(fill(ui.say(NOT_ALL), items.len())).spoken());
    section
        .child(choice_list(format!("groups {what}")).children(items))
        .children(not_all)
        .children(not_known)
        .children(explains)
}

fn try_again(cx: &mut App, platform: Platform, kind: FavoriteKind) {
    let questions = questions(Store::of(cx), platform, kind);
    if !Asks::again(cx, platform, &questions) {
        say_not_again(cx, true);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const PLATFORM: Platform = Platform::ALL[0];

    fn in_group(group: &str) -> InGroup {
        InGroup {
            group: group.into(),
            entry: None,
        }
    }

    fn with_groups(ids: &[&str]) -> Favorites {
        let group = |id: &&str| FavoriteGroup {
            kind: FavoriteKind::World,
            id: (*id).into(),
            name: None,
            holds: None,
        };
        Favorites {
            groups: ids.iter().map(group).collect(),
            ..Favorites::default()
        }
    }

    /// What was only in a group that the user deleted in the game is no favorite anymore,
    /// and nobody has to ask for that. A group VRX never knew says nothing.
    #[test]
    fn a_world_goes_with_its_last_group() {
        let mut favorites = GameFavorites::default();
        let world = |id: &str, groups: &[&str]| {
            let groups = groups.iter().map(|one| in_group(one)).collect();
            (Key::new(PLATFORM, id), groups)
        };
        favorites.read(PLATFORM, with_groups(&["quiet", "loud"]));
        let all = vec![
            world("harbor", &["quiet"]),
            world("garden", &["quiet", "loud"]),
            world("tower", &["unknown"]),
        ];
        let worlds = GameWorlds {
            known: all.clone(),
            unknown: vec![in_group("quiet"), in_group("loud")],
            is_all: true,
        };
        favorites.read_worlds(PLATFORM, worlds);
        let left = |favorites: &GameFavorites| {
            let worlds = &favorites.worlds[&PLATFORM];
            (worlds.known.clone(), worlds.unknown.len())
        };
        favorites.read(PLATFORM, with_groups(&["loud", "quiet"]));
        assert_eq!(left(&favorites), (all, 2));
        favorites.read(PLATFORM, with_groups(&["loud"]));
        let mut some = vec![world("garden", &["loud"]), world("tower", &["unknown"])];
        assert_eq!(left(&favorites), (some.clone(), 1));
        favorites.read(PLATFORM, with_groups(&[]));
        some.remove(0);
        assert_eq!(left(&favorites), (some, 0));
    }

    /// The list of friends can have gaps, and the group is as full as it is.
    #[test]
    fn whoever_is_not_in_the_list_counts_all_the_same() {
        let mut data = Data::default();
        let group = FavoriteGroup {
            kind: FavoriteKind::Friend,
            id: "close".into(),
            name: None,
            holds: Some(1),
        };
        let somebody = Key::new(PLATFORM, "somebody");
        let favorites = Favorites {
            one_group_each: true,
            groups: vec![group],
            friends: BTreeMap::from([("somebody".into(), vec![in_group("close")])]),
            ..Favorites::default()
        };
        data.favorites_mut().read(PLATFORM, favorites);
        assert_eq!(everyone(&data, PLATFORM), BTreeSet::from([somebody]));
        let counts = counts(&data, PLATFORM, FavoriteKind::Friend);
        assert_eq!(counts.get("close"), Some(&1));
    }

    /// A platform that stopped at so many cannot say whether that was all, but full groups
    /// can. That stays so when the user takes one out.
    #[test]
    fn nothing_is_missing_when_no_more_fit_in() {
        let harbor = (Key::new(PLATFORM, "harbor"), vec![in_group("quiet")]);
        let tower = (Key::new(PLATFORM, "tower"), vec![in_group("loud")]);
        for (holds, is_all, lacks) in [
            (Some(1), false, false),
            (Some(2), false, true),
            (None, false, true),
            (Some(2), true, false),
            (None, true, false),
        ] {
            let mut data = Data::default();
            let mut groups = with_groups(&["quiet", "loud"]);
            groups.groups.iter_mut().for_each(|it| it.holds = holds);
            data.favorites_mut().read(PLATFORM, groups);
            let worlds = GameWorlds {
                known: vec![harbor.clone(), tower.clone()],
                unknown: Vec::new(),
                is_all,
            };
            data.favorites_mut().read_worlds(PLATFORM, worlds);
            let answers = |data: &Data| {
                let favorites = data.favorites();
                [
                    favorites.lacks_worlds(PLATFORM),
                    favorites.lacks_some(PLATFORM),
                ]
            };
            assert_eq!(answers(&data), [lacks; 2], "{holds:?} {is_all}");
            put(&mut data, FavoriteKind::World, &tower.0, Vec::new());
            assert_eq!(answers(&data), [lacks; 2], "{holds:?} {is_all}");
            // Whoever signs in next has other ones.
            data.favorites_mut().forget(PLATFORM);
            assert_eq!(answers(&data), [false; 2]);
        }
    }

    /// It has a place in its group, so the number is right, but nobody can show it.
    #[test]
    fn a_world_that_is_gone_is_counted_and_said() {
        let mut data = Data::default();
        let mut groups = with_groups(&["quiet"]);
        groups.groups[0].holds = Some(3);
        data.favorites_mut().read(PLATFORM, groups);
        let worlds = GameWorlds {
            known: vec![(Key::new(PLATFORM, "harbor"), vec![in_group("quiet")])],
            unknown: vec![in_group("quiet")],
            is_all: true,
        };
        data.favorites_mut().read_worlds(PLATFORM, worlds);
        let counts = counts(&data, PLATFORM, FavoriteKind::World);
        assert_eq!(counts.get("quiet"), Some(&2));
        let favorites = data.favorites();
        assert!(favorites.lacks_worlds(PLATFORM) && !favorites.has_more_worlds(PLATFORM));
        assert!(!favorites.lacks_some(PLATFORM));
    }

    /// Whoever wants all the favorites has to know that there are others.
    #[test]
    fn groups_that_vrx_does_not_read_are_missing_too() {
        for (kind, lacks) in [
            (None, false),
            (Some(FavoriteKind::Friend), true),
            (Some(FavoriteKind::World), true),
        ] {
            let mut favorites = GameFavorites::default();
            assert!(!favorites.lacks_some(PLATFORM), "nothing is read yet");
            let has_more = kind.into_iter().collect();
            let groups = with_groups(&["quiet"]);
            let read = Favorites { has_more, ..groups };
            favorites.read(PLATFORM, read);
            favorites.read_worlds(PLATFORM, GameWorlds::default());
            assert_eq!(favorites.lacks_some(PLATFORM), lacks, "{kind:?}");
        }
    }
}
