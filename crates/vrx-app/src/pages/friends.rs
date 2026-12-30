//! The Friends page: favorites who are around first, then everyone by how much they
//! are around.

use std::{
    cmp::Reverse,
    collections::{BTreeMap, BTreeSet, HashMap},
    rc::Rc,
};

use gpui::{
    AnyElement, App, Context, IntoElement, ParentElement, Render, Subscription, Task, Window,
};
use vrx_core::{Access, AccessTier, Person, Platform, Whereabouts, name_order};
use vrx_ui::{
    Ui,
    kit::*,
    labels::{Language, Words, words},
    tokens::ControlSize,
};

use super::{
    page_with_top,
    sources::{self, Sources, refresh},
};
use crate::{
    data::{Data, Key},
    favorites::{FirstGroup, is_in_a_group},
    history::{LastTimes, Owner},
    link::Places,
    people::found_row,
    settings::{FriendOrder, Settings},
    store::{PageId, Store},
    words::{LOADING, people},
};

const SEARCH: Words = words("Search friends", "フレンドを検索");
const NO_MATCH: Words = words(
    "No friends match your search",
    "検索に一致するフレンドはいません",
);
const EMPTY: Words = words("No friends yet", "まだフレンドはいません");
const ORDER: Words = words("Order inside each group", "各グループ内の並び順");
const STARRED: Words = words("Starred in VRX", "VRX の星");
/// The settings' name for them.
const STARRED_KEY: &str = "Starred";

/// How many empty rows show while the list is on its way.
const ROWS: usize = 6;

impl FriendOrder {
    const ALL: [Self; 4] = [Self::Name, Self::Recent, Self::World, Self::Joinable];

    const fn label(self) -> Words {
        match self {
            Self::Name => words("Name", "名前"),
            Self::Recent => words("Recent", "最近"),
            Self::World => words("World", "ワールド"),
            Self::Joinable => words("Joinable", "参加可能"),
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Section {
    Favorites,
    InGame,
    Online,
    Offline,
}

impl Section {
    const ALL: [Self; 4] = [Self::Favorites, Self::InGame, Self::Online, Self::Offline];

    /// What the settings call it.
    pub fn key(self) -> String {
        format!("{self:?}")
    }

    const fn label(self) -> Words {
        match self {
            Self::Favorites => words("Favorites", "お気に入り"),
            Self::InGame => words("In-Game", "ゲーム中"),
            Self::Online => words("Online", "オンライン"),
            Self::Offline => words("Offline", "オフライン"),
        }
    }

    fn has(self, person: &Person, is_favorite: bool) -> bool {
        match self {
            Self::Favorites => is_favorite,
            Self::InGame => person.is_in_game(),
            Self::Online => person.is_online() && !person.is_in_game(),
            Self::Offline => !person.is_online(),
        }
    }
}

/// A room, by its platform, its world and its own id.
type Room<'a> = (Platform, &'a str, &'a str);

/// The first place of a person that shows: what its world is called, and which room
/// it is.
fn place(person: &Person) -> Option<(&str, Room<'_>)> {
    let mut accounts = person.accounts().iter();
    accounts.find_map(|one| match one.whereabouts() {
        Whereabouts::At(place) => {
            let room = (one.platform, &*place.world_id, &*place.instance_id);
            Some((&*place.world, room))
        }
        Whereabouts::Private | Whereabouts::Nowhere => None,
    })
}

/// How far from open to everybody a room is. A group's room is as open as one of a person's
/// that lets in as many.
const fn steps_to_join(access: Access) -> u8 {
    match access {
        Access::Tier(AccessTier::Public | AccessTier::GroupPublic) => 0,
        Access::Tier(AccessTier::FriendsPlus | AccessTier::GroupPlus) => 1,
        Access::Tier(AccessTier::Friends) => 2,
        Access::Tier(AccessTier::InvitePlus) => 3,
        Access::Tier(AccessTier::Invite | AccessTier::Group) => 4,
        Access::OfflineInstance | Access::Unknown => 5,
    }
}

/// Puts people in the order the user picked. Whoever ties goes by name. `on_file` is what
/// the history says about when they did something.
fn sort(who: &mut [&Person], order: FriendOrder, data: &Data, on_file: &LastTimes) {
    who.sort_by_cached_key(|person| name_order(person.name()));
    match order {
        FriendOrder::Name => {}
        FriendOrder::Recent => {
            let last = data.last_times();
            who.sort_by_cached_key(|person| {
                let accounts = person.accounts().iter();
                let last = accounts.map(|one| {
                    let in_memory = last.get(&(one.platform, one.id.as_str()));
                    in_memory.max(on_file.get(&Key::of(one)))
                });
                Reverse(last.max().flatten().copied())
            });
        }
        FriendOrder::World => {
            let mut together: HashMap<Room<'_>, usize> = HashMap::new();
            for (_, room) in who.iter().filter_map(|person| place(person)) {
                *together.entry(room).or_default() += 1;
            }
            let places: HashMap<_, _> = who
                .iter()
                .filter_map(|person| {
                    let (world, room) = place(person)?;
                    let count = Reverse(together.get(&room).copied());
                    Some((Key::of(person.main()), (count, name_order(world), room)))
                })
                .collect();
            who.sort_by_cached_key(|person| {
                let place = places.get(&Key::of(person.main())).cloned();
                (place.is_none(), place)
            });
        }
        FriendOrder::Joinable => who.sort_by_cached_key(|person| {
            let places = person.joinable_places();
            let steps = places.map(|(_, place)| steps_to_join(place.access.access));
            steps.min().unwrap_or(u8::MAX)
        }),
    }
}

/// Some favorites with a name of their own.
struct FavoritesIn<'a> {
    key: String,
    name: String,
    who: Vec<&'a Person>,
}

/// Favorites under the first group they are in, in a game, then the ones that only have
/// a star in VRX. Nobody is in two of them.
fn favorite_groups<'a>(
    who: &[&'a Person],
    uses_game: bool,
    ui: &Ui,
    data: &Data,
) -> Vec<FavoritesIn<'a>> {
    let mut groups: BTreeMap<FirstGroup, Vec<&Person>> = BTreeMap::new();
    let mut starred = Vec::new();
    for &person in who {
        let group = uses_game.then(|| FirstGroup::of(person, data)).flatten();
        match group {
            Some(group) => groups.entry(group).or_default().push(person),
            None => starred.push(person),
        }
    }
    let named = groups.into_iter().map(|(group, who)| FavoritesIn {
        key: group.key(data),
        name: group.name(data, ui),
        who,
    });
    let starred = (!starred.is_empty()).then(|| FavoritesIn {
        key: STARRED_KEY.into(),
        name: ui.say(STARRED).into(),
        who: starred,
    });
    named.chain(starred).collect()
}

/// What the user can fold away.
#[derive(Clone, Debug)]
enum Fold {
    Section(Section),
    /// One group of favorites, by its key.
    Group(String),
    /// It is folded away until the user wants to see them.
    OfflineFavorites,
}

impl Fold {
    fn key(&self) -> String {
        match self {
            Self::Section(section) => section.key(),
            Self::Group(key) => key.clone(),
            Self::OfflineFavorites => format!("{self:?}"),
        }
    }

    /// Whether everybody in it looks offline.
    fn is_offline(&self) -> bool {
        match self {
            Self::Section(section) => *section == Section::Offline,
            Self::OfflineFavorites => true,
            Self::Group(_) => false,
        }
    }

    fn turn(&self, settings: &mut Settings) {
        if let Self::OfflineFavorites = self {
            settings.offline_favorites = !settings.offline_favorites;
        } else if !settings.folded.remove(&self.key()) {
            settings.folded.insert(self.key());
        }
    }
}

/// One line of the list.
enum Line {
    Header {
        fold: Fold,
        title: String,
        open: bool,
    },
    /// Somebody can be in two sections.
    Person(Section, Box<Person>),
}

impl Line {
    const fn kind(&self) -> usize {
        match self {
            Self::Header {
                fold: Fold::Section(_),
                ..
            } => 0,
            Self::Header { .. } => 1,
            Self::Person(..) => 2,
        }
    }

    /// `words` are what the user looks for.
    fn draw(&self, words: &str, cx: &App) -> AnyElement {
        match self {
            Self::Header { fold, title, open } => {
                let turn = {
                    let fold = fold.clone();
                    let is_searching = !words.is_empty();
                    move |_: &_, _: &mut _, cx: &mut App| {
                        // A search opens everything, so nobody would see what this does.
                        if !is_searching {
                            Store::change_settings(cx, |settings| fold.turn(settings));
                        }
                    }
                };
                let header = folding_header(fold.key(), title.clone(), *open, turn);
                let header = match fold {
                    Fold::Section(_) => header,
                    Fold::Group(_) | Fold::OfflineFavorites => header.quiet(),
                };
                header.into_any_element()
            }
            Self::Person(section, person) => {
                let id = format!("{section:?} {}", Key::of(person.main()));
                found_row(id, person, words, cx.global::<Ui>(), Store::of(cx)).into_any_element()
            }
        }
    }
}

/// Everything the list depends on. While it is the same, so is the list.
#[derive(PartialEq)]
struct Asked {
    friends: u64,
    /// Only for the order that goes by what people did last.
    newest: Option<i64>,
    shown: Vec<Platform>,
    order: FriendOrder,
    folded: BTreeSet<String>,
    offline_favorites: bool,
    starred: BTreeSet<Key>,
    uses_game: bool,
    words: String,
    language: Language,
    /// How far VRX is with who is online on the platforms that are showing.
    places: Places,
}

impl Asked {
    fn new(words: &str, places: Places, ui: &Ui, store: &Store) -> Self {
        let settings = &store.settings;
        let newest = store.data.events.front().map(|entry| entry.id);
        Self {
            friends: store.data.version(),
            newest: newest.filter(|_| settings.friend_order == FriendOrder::Recent),
            shown: ui.platforms.iter().filter(|one| ui.shows(*one)).collect(),
            order: settings.friend_order,
            folded: settings.folded.clone(),
            offline_favorites: settings.offline_favorites,
            starred: store.starred(ui),
            uses_game: settings.game_favorites,
            words: words.trim().to_owned(),
            language: ui.language,
            places,
        }
    }

    fn lines(&self, ui: &Ui, data: &Data, on_file: &LastTimes) -> Rc<[Line]> {
        let everyone = data.people(ui);
        let is_favorite = |person: &Person| {
            self.starred.contains(&Key::of(person.main()))
                || self.uses_game && is_in_a_group(person, data)
        };
        let found = everyone.iter().filter(|one| one.is_called(&self.words));
        let mut found: Vec<&Person> = found.collect();
        sort(&mut found, self.order, data, on_file);
        let is_searching = !self.words.is_empty();
        let mut lines = Vec::new();
        for section in Section::ALL {
            let who = found.iter();
            let who = who.filter(|person| section.has(person, is_favorite(person)));
            let who: Vec<&Person> = who.copied().collect();
            // A search looks in every section, folded or not, and leaves out the
            // ones without a match.
            if who.is_empty() && (is_searching || section == Section::Favorites) {
                continue;
            }
            // Favorites are there to see who is around.
            let (who, away) = match section {
                Section::Favorites => who.into_iter().partition(|person| person.is_online()),
                Section::InGame | Section::Online | Section::Offline => (who, Vec::new()),
            };
            let is_open = |fold: &Fold| is_searching || !self.folded.contains(&fold.key());
            let header = |fold: Fold, name: &str, who: &[&Person], open: bool| {
                let is_known = match self.places {
                    Places::Known => true,
                    // Somebody who did not come can be the one.
                    Places::InPart => !who.is_empty(),
                    // As long as VRX does not know who is online, that can be anybody who
                    // looks offline. So neither their number nor a zero is right.
                    Places::Missing | Places::Loading => !who.is_empty() && !fold.is_offline(),
                };
                let how_many = if is_known {
                    who.len().to_string()
                } else {
                    sources::NOT_YET.to_owned()
                };
                Line::Header {
                    fold,
                    title: format!("{name} ({how_many})"),
                    open,
                }
            };
            let line = |person: &&Person| Line::Person(section, Box::new((*person).clone()));
            let fold = Fold::Section(section);
            let open = is_open(&fold);
            lines.push(header(fold, ui.say(section.label()), &who, open));
            if !open {
                continue;
            }
            if section == Section::Favorites {
                let groups = favorite_groups(&who, self.uses_game, ui, data);
                // A single one needs no name of its own.
                let has_names = groups.len() > 1;
                for FavoritesIn { key, name, who } in groups {
                    let fold = Fold::Group(key);
                    let open = !has_names || is_open(&fold);
                    lines.extend(has_names.then(|| header(fold, &name, &who, open)));
                    lines.extend(who.iter().filter(|_| open).map(line));
                }
            } else {
                lines.extend(who.iter().map(line));
            }
            if !away.is_empty() {
                let open = is_searching || self.offline_favorites;
                let name = ui.say(Section::Offline.label());
                lines.push(header(Fold::OfflineFavorites, name, &away, open));
                lines.extend(away.iter().filter(|_| open).map(line));
            }
        }
        lines.into()
    }
}

/// When friends last did something by the time the page opened, also what was never in
/// memory. For the order that goes by it.
#[derive(Default)]
struct OnFile {
    /// Whose friends it is about, and how often something was deleted by then.
    asked: Option<(Vec<Owner>, u64)>,
    times: LastTimes,
    reading: Option<Task<()>>,
}

pub struct Friends {
    search: Typed,
    on_file: OnFile,
    listed: Option<(Asked, Rc<[Line]>)>,
    _searching: [Subscription; 3],
}

impl Friends {
    pub fn new(cx: &mut Context<Self>) -> Self {
        let search = Typed::new(&Store::of(cx).friend_search.clone(), cx);
        let typed = search.clone();
        let searching = [
            search.redraws(cx),
            search.on_change(cx, move |cx| {
                let words = typed.text(cx);
                cx.global_mut::<Store>().friend_search = words;
            }),
            search.on_slash(cx, |cx| Store::of(cx).is_covered()),
        ];
        Self {
            search,
            on_file: OnFile::default(),
            listed: None,
            _searching: searching,
        }
    }

    /// Asks the history when friends last did something, unless it said so already. What
    /// they do from now on the memory knows.
    fn ask_the_file(&mut self, cx: &mut Context<Self>) {
        let store = Store::of(cx);
        if store.settings.friend_order != FriendOrder::Recent {
            return;
        }
        let shown = cx.global::<Ui>().platforms.iter();
        let of: Vec<Owner> = shown.filter_map(|one| store.links.owner(one)).collect();
        let asked = Some((of.clone(), store.history.deletions()));
        if self.on_file.asked == asked {
            return;
        }
        let times = store.history.last_times(cx, of);
        let reading = cx.spawn(async move |this, cx| {
            let times = times.await.unwrap_or_default();
            this.update(cx, |this, cx| {
                (this.on_file.times, this.listed) = (times, None);
                cx.notify();
            })
            .ok();
        });
        (self.on_file.asked, self.on_file.reading) = (asked, Some(reading));
    }

    /// Everyone the page shows. Drawing it again does not sort it again.
    fn lines(&mut self, cx: &mut Context<Self>) -> Rc<[Line]> {
        self.ask_the_file(cx);
        let ui = cx.global::<Ui>();
        let store = Store::of(cx);
        let sources = Sources::friends(sources::FRIENDS, ui, store);
        let places = sources.places(store, cx.background_executor().now());
        let asked = Asked::new(&self.search.text(cx), places, ui, store);
        if let Some((_, lines)) = self.listed.as_ref().filter(|(for_, _)| *for_ == asked) {
            return lines.clone();
        }
        let lines = asked.lines(ui, &store.data, &self.on_file.times);
        self.listed = Some((asked, lines.clone()));
        lines
    }
}

impl Render for Friends {
    fn render(&mut self, _window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let lines = self.lines(cx);
        let ui = cx.global::<Ui>();
        let store = Store::of(cx);
        let page = page_with_top(PageId::Friends, cx);
        let sources = Sources::friends(sources::FRIENDS, ui, store);
        if let Some(connect) = sources.connect(Icon::Friends, ui) {
            return page.child(glass_panel().child(connect));
        }

        let count = store.data.people(ui).len() as u32;
        let words = self.search.text(cx).trim().to_owned();
        let is_searching = !words.is_empty();
        let is_anyone = lines.iter().any(|line| matches!(line, Line::Person(..)));
        let nobody = if count == 0 {
            // One that is still on its way may have some.
            sources.is_all_here().then_some(EMPTY)
        } else {
            (is_searching && !is_anyone).then_some(NO_MATCH)
        };
        let nobody = nobody.map(|words| empty_state(Icon::Friends, ui.say(words), ""));
        let loading = (count == 0 && sources.is_loading()).then(|| loading_rows("loading", ROWS));
        let list = (count > 0)
            .then(|| long_list(lines, Line::kind, move |line, _, cx| line.draw(&words, cx)));

        // While friends are on their way, nobody knows how many there are. When some did not
        // come, a notice says so, and that there are none is not true.
        let how_many = if sources.is_loading() {
            ui.say(LOADING).to_owned()
        } else if count > 0 || sources.is_all_here() {
            people(ui, count)
        } else {
            sources::NOT_YET.to_owned()
        };
        let orders = FriendOrder::ALL.map(|order| (order, ui.say(order.label())));
        let order = segmented(
            "order",
            orders,
            &store.settings.friend_order,
            |order, _, cx| {
                let order = *order;
                Store::change_settings(cx, |settings| settings.friend_order = order);
            },
        );
        let refresh = refresh(ui, store)
            .kind(ButtonKind::Quiet)
            .sized(ControlSize::Small);
        page.child(
            glass_panel().child(
                stack()
                    .child(
                        toolbar()
                            .child(order.label(ui.say(ORDER)))
                            .at_end(note(how_many))
                            .at_end(refresh),
                    )
                    .children(sources.notices(ui))
                    .children(sources::unseen(ui, store, cx.background_executor().now()))
                    .child(text_field("search", &self.search, ui.say(SEARCH)))
                    .children(list)
                    .children(loading)
                    .children(nobody),
            ),
        )
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::sample::sample;

    /// Everyone from the sample.
    fn data() -> Data {
        let sample = sample().unwrap();
        let mut data = Data::default();
        for friend in sample.friends {
            data.friends_mut().insert(Key::of(&friend), friend);
        }
        for (platform, favorites) in sample.favorites {
            data.favorites_mut().read(platform, favorites);
        }
        data.link(sample.settings.linked);
        data
    }

    fn names(order: FriendOrder) -> Vec<String> {
        let data = data();
        let people = data.people(&Ui::default());
        let mut who: Vec<&Person> = people.iter().collect();
        sort(&mut who, order, &data, &LastTimes::new());
        who.iter().map(|one| one.name().to_owned()).collect()
    }

    #[test]
    fn every_order_lists_everyone_once() {
        let mut by_name = names(FriendOrder::Name);
        assert!(by_name.is_sorted_by_key(|name| name_order(name)));
        by_name.sort();
        for order in FriendOrder::ALL {
            let mut listed = names(order);
            listed.sort();
            assert_eq!(listed, by_name, "{order:?}");
        }
    }

    #[test]
    fn world_keeps_a_room_together_and_puts_the_fullest_first() {
        let data = data();
        let people = data.people(&Ui::default());
        let mut who: Vec<&Person> = people.iter().collect();
        sort(&mut who, FriendOrder::World, &data, &LastTimes::new());
        let rooms: Vec<_> = who
            .iter()
            .map(|one| place(one).map(|(_, room)| room))
            .collect();
        let mut groups: Vec<_> = rooms.chunk_by(|one, next| one == next).collect();
        // Whoever is nowhere to be seen comes last.
        let nowhere = groups.pop().unwrap();
        assert!(nowhere.iter().all(Option::is_none));
        assert!(groups.is_sorted_by_key(|room| Reverse(room.len())));
        let mut seen: Vec<_> = groups.iter().map(|room| room[0].unwrap()).collect();
        let count = seen.len();
        seen.sort_unstable();
        seen.dedup();
        assert!(count > 1 && seen.len() == count);
    }

    #[test]
    fn joinable_puts_whoever_cannot_be_joined_last() {
        let data = data();
        let people = data.people(&Ui::default());
        let mut who: Vec<&Person> = people.iter().collect();
        sort(&mut who, FriendOrder::Joinable, &data, &LastTimes::new());
        let joinable = |person: &&Person| person.joinable_places().next().is_some();
        assert!(who.is_sorted_by_key(|person| !joinable(person)));
    }

    #[test]
    fn a_public_room_of_a_group_is_as_open_as_any() {
        let tiers = [
            [AccessTier::Public, AccessTier::GroupPublic],
            [AccessTier::FriendsPlus, AccessTier::GroupPlus],
            [AccessTier::Friends, AccessTier::Friends],
            [AccessTier::InvitePlus, AccessTier::InvitePlus],
            [AccessTier::Invite, AccessTier::Group],
        ];
        let steps = tiers.map(|same| same.map(|tier| steps_to_join(Access::Tier(tier))));
        for (step, [one, other]) in steps.into_iter().enumerate() {
            assert_eq!((usize::from(one), other), (step, one));
        }
    }

    #[test]
    fn everyone_is_in_one_section_besides_favorites() {
        let data = data();
        let ui = Ui::default();
        let asked = Asked {
            friends: data.version(),
            newest: None,
            shown: ui.platforms.iter().collect(),
            order: FriendOrder::Name,
            folded: BTreeSet::new(),
            offline_favorites: false,
            starred: BTreeSet::new(),
            uses_game: true,
            words: String::new(),
            language: ui.language,
            places: Places::Known,
        };
        let count = |asked: &Asked, favorites| {
            let lines = asked.lines(&ui, &data, &LastTimes::new());
            let is_it = |line: &&Line| match line {
                Line::Person(section, _) => (*section == Section::Favorites) == favorites,
                Line::Header { .. } => false,
            };
            lines.iter().filter(is_it).count()
        };
        assert_eq!(count(&asked, false), data.people(&ui).len());

        // Favorites who are offline are there once the user wants to see them.
        let around = count(&asked, true);
        let is_favorite = |person: &&Person| is_in_a_group(person, &data);
        let people = data.people(&ui);
        let favorites: Vec<_> = people.iter().filter(is_favorite).collect();
        let is_around = |person: &&&Person| person.is_online();
        assert_eq!(around, favorites.iter().filter(is_around).count());
        assert!(0 < around && around < favorites.len());
        let asked = Asked {
            offline_favorites: true,
            ..asked
        };
        assert_eq!(count(&asked, true), favorites.len());

        // Any group of them can be folded away, and stays under its name.
        let groups = |asked: &Asked| {
            let lines = asked.lines(&ui, &data, &LastTimes::new());
            let folds = lines.iter().filter_map(|line| match line {
                Line::Header { fold, .. } => Some(fold.clone()),
                Line::Person(..) => None,
            });
            let groups = folds.filter(|fold| matches!(fold, Fold::Group(_)));
            groups.map(|fold| fold.key()).collect::<Vec<_>>()
        };
        let named = groups(&asked);
        assert!(named.len() > 1);
        let mut settings = Settings::default();
        settings.folded.clear();
        for key in &named {
            Fold::Group(key.clone()).turn(&mut settings);
        }
        let asked = Asked {
            folded: settings.folded,
            ..asked
        };
        assert_eq!(count(&asked, true), favorites.len() - around);
        assert_eq!(groups(&asked), named);

        let folded = Asked {
            folded: Section::ALL.map(Section::key).into(),
            ..asked
        };
        assert_eq!(
            folded.lines(&ui, &data, &LastTimes::new()).len(),
            Section::ALL.len()
        );
        let searched = Asked {
            words: "nobody is called this".into(),
            ..folded
        };
        assert!(searched.lines(&ui, &data, &LastTimes::new()).is_empty());
    }
}
