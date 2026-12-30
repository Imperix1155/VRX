//! The Search page: people and worlds by name.

use std::{collections::HashSet, rc::Rc};

use gpui::{AnyElement, App, Context, IntoElement, ParentElement, Render, Window};
use vrx_core::{Friend, Person, Platform, name_order};
use vrx_platforms::Found;
use vrx_ui::{
    Ui,
    kit::*,
    labels::{Words, words},
    tokens::ControlSize,
};

use super::{
    in_turns, page_with_top,
    sources::{self, Sources},
};
use crate::{
    asks::Question,
    data::{Data, Key},
    people::{face, person_row},
    pictures::Shown,
    store::{Details, PageId, Store},
    words::page_name,
    worlds::{in_a_grid, world_card},
};

const FIELD: Words = words("Search people and worlds", "人とワールドを検索");
const HINT: Words = words(
    "Press Enter to search people and worlds by name.",
    "Enterで人とワールドを名前で検索します。",
);
const TOO_SHORT: Words = words("Type at least 2 letters.", "2文字以上入力してください。");
const TOO_LONG: Words = words("Type at most 64 letters.", "64文字以内で入力してください。");
const PEOPLE: Words = words("People", "人");
const WORLDS: Words = words("Worlds", "ワールド");
const NO_PEOPLE: Words = words("No people found.", "人は見つかりませんでした。");
const NO_WORLDS: Words = words("No worlds found.", "ワールドは見つかりませんでした。");

/// The fewest letters a platform is asked to search for.
const SHORTEST: usize = 2;
/// The most letters. VRChat's adapter asks for no more.
const LONGEST: usize = 64;
/// How many empty rows and cards show while a search is on its way.
const ROWS: usize = 3;

pub struct Search {
    typed: Typed,
    /// Why no platform was asked for what was typed last.
    problem: Option<Words>,
    listed: Option<(Asked, Rc<[Somebody]>)>,
}

impl Search {
    pub fn new(window: &mut Window, cx: &mut Context<Self>) -> Self {
        // What is on the page was found by these, when only the window was closed.
        let words = Store::of(cx).searching.clone().unwrap_or_default();
        let typed = Typed::new("", cx);
        typed.fill(&words, cx);
        typed.focus(window, cx);
        Self {
            typed,
            problem: None,
            listed: None,
        }
    }

    fn search(&mut self, cx: &mut Context<Self>) {
        let words = self.typed.text(cx).trim().to_owned();
        self.problem = match words.chars().count() {
            0..SHORTEST => Some(TOO_SHORT),
            SHORTEST..=LONGEST => None,
            _ => Some(TOO_LONG),
        };
        let words = self.problem.is_none().then_some(words);
        Store::show(cx, |store| store.searching = words);
        cx.notify();
    }

    /// Everybody the page shows. Drawing it again does not look through all friends again.
    fn people(&mut self, words: &str, cx: &App) -> Rc<[Somebody]> {
        if words.is_empty() {
            return Rc::default();
        }
        let (ui, store) = (cx.global::<Ui>(), Store::of(cx));
        let found = found(words, ui, store);
        let asked = Asked {
            words: words.to_owned(),
            friends: store.data.version(),
            shown: ui.platforms.iter().filter(|one| ui.shows(*one)).collect(),
            found: found.iter().map(|one| one.people.clone()).collect(),
        };
        if let Some((_, who)) = self.listed.as_ref().filter(|(for_, _)| *for_ == asked) {
            return who.clone();
        }
        let who = asked.people(ui, &store.data);
        self.listed = Some((asked, who.clone()));
        who
    }
}

/// Somebody who is not a friend. Whether they are online is not known.
fn stranger_row(stranger: &Friend, store: &Store) -> Surface {
    let key = Key::of(stranger);
    let name = stranger.name.clone();
    let platform = stranger.platform;
    platform_row(platform)
        .child(person(name.clone()).picture(face(stranger, store)))
        .child(title_and_detail(name.clone(), ""))
        .child(platform_name_pill(platform))
        .on_press(format!("stranger {key}"), name, move |_, _, cx| {
            Store::open(cx, Details::Stranger(key.clone()));
        })
}

/// What each platform that is showing said to these words.
fn found<'a>(words: &str, ui: &Ui, store: &'a Store) -> Vec<&'a Found> {
    let shown = ui.platforms.iter().filter(|one| ui.shows(*one));
    let found = shown.filter_map(|one| store.data.found.get(&(one, words.to_owned())));
    found.collect()
}

/// What the platforms said to a search so far.
struct Results<'a> {
    found: Vec<&'a Found>,
    is_loading: bool,
    /// Every platform answered, so nothing found is nothing there.
    is_all_here: bool,
}

/// Somebody a search found.
enum Somebody {
    Friend(Box<Person>),
    Stranger(Box<Friend>),
}

impl Somebody {
    const fn kind(&self) -> usize {
        match self {
            Self::Friend(_) => 0,
            Self::Stranger(_) => 1,
        }
    }

    fn row(&self, ui: &Ui, store: &Store) -> AnyElement {
        match self {
            Self::Friend(person) => {
                let id = format!("found {}", Key::of(person.main()));
                person_row(id, person, ui, store).into_any_element()
            }
            Self::Stranger(stranger) => stranger_row(stranger, store).into_any_element(),
        }
    }
}

/// Everything that decides who is on the page. While it is the same, so are they.
#[derive(PartialEq)]
struct Asked {
    words: String,
    friends: u64,
    shown: Vec<Platform>,
    /// Whom each platform found.
    found: Vec<Vec<Friend>>,
}

impl Asked {
    /// Friends with these words in their name, then everyone else the platforms found.
    fn people(&self, ui: &Ui, data: &Data) -> Rc<[Somebody]> {
        let ids: HashSet<Key> = self.found.iter().flatten().map(Key::of).collect();
        let everyone = data.people(ui);
        let is_found = |person: &&Person| {
            let mut accounts = person.accounts().iter();
            person.is_called(&self.words) || accounts.any(|one| ids.contains(&Key::of(one)))
        };
        let mut friends: Vec<&Person> = everyone.iter().filter(is_found).collect();
        friends.sort_by_cached_key(|person| name_order(person.name()));
        let friends = friends.into_iter().cloned().map(Box::new);
        let is_stranger = |one: &&Friend| data.friend(&Key::of(one)).is_none();
        let strangers = self.found.iter().map(|one| one.iter().filter(is_stranger));
        let strangers = in_turns(strangers).into_iter().cloned().map(Box::new);
        let friends = friends.map(Somebody::Friend);
        friends.chain(strangers.map(Somebody::Stranger)).collect()
    }
}

fn people(who: Rc<[Somebody]>, results: &Results<'_>, ui: &Ui) -> Option<Section> {
    let is_empty = who.is_empty();
    results
        .section(PEOPLE, NO_PEOPLE, is_empty, ui)
        .map(|part| {
            let loading = results
                .is_loading
                .then(|| loading_rows("loading-people", ROWS));
            // Only the ones in sight ask for a picture.
            let rows = (!is_empty).then(|| {
                long_list(who, Somebody::kind, |one, _, cx| {
                    one.row(cx.global::<Ui>(), Store::of(cx))
                })
            });
            part.children(rows).children(loading)
        })
}

fn worlds(results: &Results<'_>, shown: Shown, ui: &Ui, store: &Store) -> Option<Section> {
    let worlds = in_turns(results.found.iter().map(|found| &found.worlds));
    let cards = worlds.into_iter().filter_map(|world| {
        let key = Key::new(world.platform, &world.id);
        world_card(&key, shown, ui, store)
    });
    let cards: Vec<_> = cards.collect();
    let is_empty = cards.is_empty();
    results
        .section(WORLDS, NO_WORLDS, is_empty, ui)
        .map(|part| {
            let loading = results
                .is_loading
                .then(|| loading_cards("loading-worlds", ROWS).growing());
            part.child(card_grid().growing().children(cards))
                .children(loading)
        })
}

impl Results<'_> {
    /// A part of the page. `None` when a platform that could not say it may have something.
    fn section(&self, title: Words, none: Words, is_empty: bool, ui: &Ui) -> Option<Section> {
        if is_empty && !self.is_loading && !self.is_all_here {
            return None;
        }
        let none = (is_empty && !self.is_loading).then(|| note(ui.say(none)).spoken());
        Some(group(ui.say(title)).children(none))
    }
}

impl Render for Search {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let words = Store::of(cx).searching.clone().unwrap_or_default();
        let who = self.people(&words, cx);
        let ui = cx.global::<Ui>();
        let store = Store::of(cx);
        let page = page_with_top(PageId::Search, cx);
        let sources = Sources::of(&Question::Search(words.clone()), sources::SEARCH, ui, store);
        if let Some(connect) = sources.connect(Icon::Search, ui) {
            return page.child(glass_panel().child(connect));
        }
        let weak = cx.weak_entity();
        let enter = move |_: &mut Window, cx: &mut App| {
            // The page may be gone, and then nobody waits for an answer.
            weak.update(cx, Self::search).ok();
        };
        let go = button("go", ui.say(page_name(PageId::Search)))
            .kind(ButtonKind::Confirm)
            .sized(ControlSize::Large)
            .on_press(cx.listener(|page, _, _, cx| page.search(cx)));
        let field = text_field("search", &self.typed, ui.say(FIELD)).on_enter(enter);
        let head = stack().child(field_with_button(field, go));
        let panel = if let Some(problem) = self.problem {
            glass_panel().child(head.child(warning(ui.say(problem))))
        } else if words.is_empty() {
            glass_panel().child(head.child(note(ui.say(HINT))))
        } else {
            let results = Results {
                found: found(&words, ui, store),
                is_loading: sources.is_loading(),
                is_all_here: sources.is_all_here(),
            };
            glass_panel()
                .child(head.children(sources.notices(ui)))
                .children(people(who, &results, ui))
                .children(worlds(&results, in_a_grid(window), ui, store))
        };
        page.child(panel)
    }
}
