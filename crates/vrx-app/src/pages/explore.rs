//! The Explore page: public worlds, in a few lists.

use std::rc::Rc;

use gpui::{Context, IntoElement, ParentElement, Render, Window};
use vrx_core::{FavoriteKind, Platform};
use vrx_platforms::WorldList;
use vrx_ui::{
    Ui,
    kit::*,
    labels::{Words, fill, words},
};

use super::{
    in_turns, page_with_top,
    sources::{self, Sources, refresh},
};
use crate::{
    asks::Question,
    data::{Data, Key, Named},
    favorites,
    pictures::Shown,
    settings::{WORLDS_FEWEST, WORLDS_MOST},
    store::{PageId, Store},
    words::NO_WORLDS,
    worlds::{named_world_card, world_card},
};

const LISTS: Words = words("Which worlds to show", "表示するワールド");
const SHOWN: Words = words("Worlds shown", "表示するワールド");
const NO_FAVORITES: Words = words(
    "No favorite worlds yet. Open a world and press the star to keep it here.",
    "お気に入りのワールドはまだありません。ワールドを開いて星を押すと、ここに残ります。",
);
const NOT_ALL: Words = words(
    "VRX only shows your {} favorites from the first {} groups.",
    "{} のお気に入りは、最初の {} グループのものだけが表示されます。",
);
const SOME_MISSING: Words = words(
    "Some of your {} favorites couldn’t be shown.",
    "{} のお気に入りの一部を表示できませんでした。",
);

/// What a list is called, and what is in it. `None` is the user's favorites.
const ALL: [(Option<WorldList>, Words, Words); 4] = [
    (
        Some(WorldList::Popular),
        words("Popular now", "いま人気"),
        words(
            "The busiest public worlds right now.",
            "いま人が多い公開ワールド。",
        ),
    ),
    (
        Some(WorldList::New),
        words("New", "新着"),
        words("The newest public worlds.", "最新の公開ワールド。"),
    ),
    (
        Some(WorldList::Updated),
        words("Recently updated", "最近の更新"),
        words(
            "Public worlds their creators updated most recently.",
            "作者が最近更新した公開ワールド。",
        ),
    ),
    (
        None,
        words("Favorites", "お気に入り"),
        words("Worlds you starred in VRX.", "VRX で星を付けたワールド。"),
    ),
];
/// The same when the user wants the favorites of the games, too.
const WITH_GAMES: Words = words(
    "Worlds you starred in VRX, then the favorites in your game accounts.",
    "VRX で星を付けたワールドと、ゲームのアカウントのお気に入り。",
);

/// How many empty cards show while a list is on its way.
const CARDS: usize = 6;

/// The worlds of a list.
fn worlds(list: WorldList, data: &Data, ui: &Ui) -> Vec<Key> {
    let shown = ui.platforms.iter().filter(|one| ui.shows(*one));
    let lists = shown.filter_map(|platform| data.lists.get(&(platform, list)));
    in_turns(lists).into_iter().cloned().collect()
}

/// How many worlds show when somebody wants this many, and the fewest and the most there are
/// to pick. A row is full, unless the list ends in it. Nobody knows how many are `there` before
/// the list is.
fn full_rows(wanted: u32, across: u32, there: Option<usize>) -> (u32, (u32, u32)) {
    let there = there.map_or(u32::MAX, |there| there as u32);
    let full = |count: u32| count.next_multiple_of(across).min(there);
    (full(wanted), (full(WORLDS_FEWEST), full(WORLDS_MOST)))
}

/// What VRX does not show of the favorites that the user has in a game.
fn missing(platform: Platform, ui: &Ui, store: &Store) -> impl Iterator<Item = String> {
    let name = platform.info().name;
    let in_games = store.data.favorites();
    let groups = in_games.has_more(platform, FavoriteKind::World).then(|| {
        let words = fill(ui.say(NOT_ALL), name);
        fill(&words, in_games.world_groups(platform).len())
    });
    let worlds = in_games.lacks_worlds(platform);
    let worlds = worlds.then(|| fill(ui.say(SOME_MISSING), name));
    groups.into_iter().chain(worlds)
}

pub struct Explore;

impl Explore {
    /// The first worlds of a platform's list, or what stands in for them.
    fn list(
        sources: &Sources,
        (mut worlds, count): (Vec<Key>, u32),
        content: gpui::Div,
        ui: &Ui,
    ) -> gpui::Div {
        if let Some(connect) = sources.connect(Icon::Explore, ui) {
            return content.child(connect);
        }
        worlds.truncate(count as usize);
        let worlds: Rc<[Key]> = worlds.into();
        let content = content.children(sources.notices(ui));
        if !worlds.is_empty() {
            let cards = long_card_grid(worlds, |key, width, cx| {
                let shown = Shown::on_card(width);
                let card = world_card(key, shown, cx.global::<Ui>(), Store::of(cx));
                card.unwrap_or_else(|| picture_card("", ""))
            });
            return content.child(cards.growing());
        }
        if sources.is_loading() {
            return content.child(loading_cards("loading", count as usize).growing());
        }
        content.children(
            sources
                .is_all_here()
                .then(|| empty_state(Icon::Explore, ui.say(NO_WORLDS), "")),
        )
    }

    fn favorites(content: gpui::Div, ui: &Ui, store: &Store) -> gpui::Div {
        // They belong to the account that is signed in.
        let sources = Sources::favorites(sources::FAVORITES, ui, store);
        if let Some(connect) = sources.connect(Icon::Explore, ui) {
            return content.child(connect);
        }
        let notices = sources.notices(ui);
        let shown = || ui.platforms.iter().filter(|one| ui.shows(*one));
        let in_games = shown().filter(|_| store.settings.game_favorites);
        let missing: Vec<String> = in_games.flat_map(|one| missing(one, ui, store)).collect();
        let is_whole = notices.is_empty() && missing.is_empty() && !sources.is_loading();
        let missing = missing.into_iter().map(|words| note(words).spoken());
        let content = content.children(notices).children(missing);
        let favorites = in_turns(shown().map(|platform| favorites::worlds(platform, store)));
        if favorites.is_empty() {
            if sources.is_loading() {
                return content.child(loading_cards("loading", CARDS).growing());
            }
            let none = || empty_state(Icon::Explore, ui.say(NO_FAVORITES), "");
            return content.children(is_whole.then(none));
        }
        let favorites: Rc<[(Key, Named)]> = favorites.into();
        let cards = long_card_grid(favorites, |(key, world), width, cx| {
            let shown = Shown::on_card(width);
            let card = named_world_card(key, world, shown, cx.global::<Ui>(), Store::of(cx));
            card.unwrap_or_else(|| picture_card("", ""))
        });
        content.child(cards.growing())
    }
}

impl Render for Explore {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let ui = cx.global::<Ui>();
        let store = Store::of(cx);
        let lists = ALL.map(|(list, name, _)| (list, ui.say(name)));
        let lists = segmented("lists", lists, &store.list, |list, _, cx| {
            let list = *list;
            Store::show(cx, |store| store.list = list);
        });
        let has_games = store.list.is_none() && store.settings.game_favorites;
        let hint = ALL.iter().find(|(list, ..)| *list == store.list);
        let hint = hint.map(|(_, _, hint)| if has_games { WITH_GAMES } else { *hint });
        let about = toolbar().children(hint.map(|hint| page_note(ui.say(hint))));
        let lists = toolbar()
            .child(lists.label(ui.say(LISTS)))
            .at_end(refresh(ui, store));
        let content = stack().child(lists);
        let content = match store.list {
            Some(list) => {
                let sources = Sources::of(&Question::Worlds(list), sources::WORLDS, ui, store);
                let worlds = worlds(list, &store.data, ui);
                let is_known = !worlds.is_empty() || sources.is_all_here();
                let there = is_known.then_some(worlds.len());
                let across = row_width(window).growing() as u32;
                let (count, picks) = full_rows(store.settings.worlds_most, across, there);
                let shown = stepper("shown", ui.say(SHOWN), count, picks, |most, _, cx| {
                    Store::change_settings(cx, |settings| {
                        settings.worlds_most = most.min(WORLDS_MOST);
                    });
                });
                let shown = pill_row()
                    .child(page_note(ui.say(SHOWN)))
                    .child(shown.by(across));
                let content = content.child(about.at_end(shown));
                Self::list(&sources, (worlds, count), content, ui)
            }
            // However many the user has, there is nothing to pick here.
            None => Self::favorites(content.child(about), ui, store),
        };
        page_with_top(PageId::Explore, cx).child(glass_panel().child(content))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::sample::sample;

    #[test]
    fn platforms_take_turns() {
        let ui = Ui::default();
        let mut data = Data::default();
        let list = WorldList::Popular;
        for world in sample().unwrap().worlds {
            let platform = world.platform;
            let key = data.list_world(world);
            data.lists.entry((platform, list)).or_default().push(key);
        }
        let popular = worlds(list, &data, &ui);
        assert!(popular.len() >= 4);
        let turns: Vec<_> = ui.platforms.iter().collect();
        for (index, world) in popular.iter().take(4).enumerate() {
            assert!(world.is_on(turns[index % turns.len()]));
        }
        assert!(worlds(WorldList::New, &data, &ui).is_empty());
    }

    #[test]
    fn rows_are_full_as_long_as_there_are_worlds() {
        // What the user wants, how many are beside each other, how many there are.
        let rows = |wanted, across, there| full_rows(wanted, across, Some(there));
        assert_eq!(rows(6, 2, 24), (6, (2, 12)));
        assert_eq!(rows(6, 5, 24), (10, (5, 15)));
        assert_eq!(rows(WORLDS_MOST, 7, 24), (14, (7, 14)));
        // With one platform on, the last row is what is left.
        assert_eq!(rows(WORLDS_MOST, 5, 12), (12, (5, 12)));
        assert_eq!(rows(6, 5, 3), (3, (3, 3)));
        assert_eq!(rows(6, 5, 0), (0, (0, 0)));
        // While the list is on its way, as many as it may have.
        assert_eq!(full_rows(6, 5, None), (10, (5, 15)));
    }
}
