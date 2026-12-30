//! The Dashboard: a little of everything, and the way to more of it.

use std::{rc::Rc, time::Instant};

use gpui::{App, Context, IntoElement, ParentElement, Render, SharedString, Window};
use vrx_core::{Person, Request};
use vrx_platforms::WorldList;
use vrx_ui::{
    Ui,
    kit::*,
    labels::{OFF, Words, fill, words},
    tokens::{AvatarSize, ControlSize, RoundSize, Share},
};

use super::{
    hot::{Together, answer, card as together_card, help, least_friends},
    in_turns,
    inbox::{request, sender_avatar},
    page_with_top,
    sources::{self, Sources},
};
use crate::{
    arrange::{self, PointedAt, change_block, compact_switch, fill_switch},
    asks::Question,
    data::{HotRoom, Key},
    link::Places,
    pictures::Shown,
    play::{Destination, Play},
    settings::{DashboardSection, HOT_USUAL},
    store::{Details, PageId, SettingsTab, Store},
    words::{
        JOIN, NO_WORLDS, NOTHING_HOT, VIEW_ROOMS, WEARING_NOW, ago, number, page_name, sender,
        world,
    },
    worlds::world_card,
};

const LAUNCH: Words = words("Launch {}", "{}を起動");
const STARTING: Words = words("Starting {}…", "{}を起動中…");
const INVITES: Words = words("Latest invites", "最新の招待");
const POPULAR: Words = words("Popular now", "いま人気");
const HOT: Words = words("Hot Instances", "ホットインスタンス");
const SEE_ALL: Words = words("See all {}", "全{}");
const PEOPLE: Words = words("People:", "人数:");
const ONLINE: Words = words("Friends online", "オンラインのフレンド");
const IN_GAME: Words = words("In game right now", "ゲーム中");
const HOT_NOW: Words = words("Hot instances", "ホットインスタンス");
const ARRANGE: Words = words("Reorder sections", "セクションの並べ替え");
const ARRANGE_HINT: Words = words(
    "Drag a section, or move it with the up and down keys. Drag its right edge to change its \
     width, or press left and right. When a row has room left, sections that expand fill it once you are done.",
    "セクションはドラッグか上下キーで動かせます。右端のドラッグか左右キーで幅が変わります。\
     行に空きがあるときは、完了すると「広げて埋める」のセクションが広がります。",
);
const NOTHING_WORN: Words = words(
    "No avatar to show right now.",
    "いま表示できるアバターはありません。",
);
const NO_INVITES: Words = words(
    "No invites to show right now.",
    "いま表示できる招待はありません。",
);

/// How many cards a section of wide cards shows.
const FEW: usize = 2;

#[derive(Default)]
pub struct Dashboard {
    /// What Hot Instances are is showing.
    explaining: bool,
}

/// The way to a page. `None` when the user hid that page.
fn see_all(id: &'static str, label: String, page: PageId, store: &Store) -> Option<Button> {
    let button = button(id, label)
        .sized(ControlSize::Small)
        .on_press(move |_, _, cx| Store::go(cx, page));
    store.settings.shows(page).then_some(button)
}

/// Makes a card open a page, unless the user hid that page.
fn leading(card: Surface, id: String, label: SharedString, page: PageId, store: &Store) -> Surface {
    if !store.settings.shows(page) {
        return card.named(id, label);
    }
    card.on_press(id, label, move |_, _, cx| Store::go(cx, page))
}

/// A section with nothing in it, unless the user wants those to be gone.
fn empty(section: Section, words: Words, ui: &Ui, store: &Store) -> Option<Section> {
    let is_shown = !store.settings.hides_empty;
    is_shown.then(|| section.child(note(ui.say(words))))
}

/// The same for something that VRX asks for. As long as not everybody has answered, the
/// section says that and not that there is nothing.
fn without(
    section: Section,
    (id, words): (&'static str, Words),
    sources: &Sources,
    ui: &Ui,
    store: &Store,
) -> Option<Section> {
    if sources.is_all_here() {
        return empty(section, words, ui, store);
    }
    let is_shown = !store.settings.hides_empty;
    is_shown.then(|| {
        let loading = sources.is_loading().then(|| loading_rows(id, 1));
        section.children(sources.notices(ui)).children(loading)
    })
}

/// How many friends are around. The number of hot instances goes with the section
/// that lists them, which can be off.
fn numbers(sources: &Sources, places: Places, ui: &Ui, store: &Store) -> Columns {
    let people = store.data.people(ui);
    let count = |is_counted: fn(&Person) -> bool| {
        let people = people.iter().filter(|person| is_counted(person));
        sources.count(people.count(), places)
    };
    let hot = !store
        .settings
        .hidden_sections
        .contains(&DashboardSection::Hot);
    let hot = hot.then(|| {
        let rooms = store.data.hot_rooms(ui, store.settings.hot_least);
        number_card(sources.count(rooms.len(), places), ui.say(HOT_NOW))
    });
    columns()
        .child(number_card(count(Person::is_online), ui.say(ONLINE)))
        .child(number_card(count(Person::is_in_game), ui.say(IN_GAME)))
        .children(hot)
}

fn wearing(ui: &Ui, store: &Store) -> Option<Section> {
    let shown = ui.platforms.iter().filter(|one| ui.shows(*one));
    let worn = shown.filter_map(|platform| store.data.worn.get(&platform));
    let cards: Vec<_> = worn
        .map(|avatar| {
            let platform = avatar.platform;
            let picture = avatar.picture.as_deref();
            let picture = store.pictures.get(platform, picture, Shown::Small);
            let card = platform_card(platform).children(picture.map(thumb)).child(
                title_and_detail(avatar.name.clone(), "").pill_under(platform_name_pill(platform)),
            );
            let id = format!("worn {}", Key::new(platform, &avatar.id));
            leading(card, id, avatar.name.clone().into(), PageId::Avatars, store)
        })
        .collect();
    let avatars = see_all(
        "all-avatars",
        ui.say(page_name(PageId::Avatars)).to_owned(),
        PageId::Avatars,
        store,
    );
    let section = section(ui.say(WEARING_NOW)).action(avatars);
    if cards.is_empty() {
        let sources = Sources::of(&Question::Worn, sources::AVATARS, ui, store);
        return without(section, ("loading-worn", NOTHING_WORN), &sources, ui, store);
    }
    Some(section.child(card_row().children(cards)))
}

/// The newest invite from each platform.
fn invites(now: Instant, ui: &Ui, store: &Store) -> Option<Section> {
    let is_invite = |item: &&vrx_core::InboxItem| {
        ui.shows(item.platform) && !matches!(item.what, Request::Friend)
    };
    let invites: Vec<_> = store.data.inbox.iter().filter(is_invite).collect();
    let newest = |platform| invites.iter().find(|item| item.platform == platform);
    let cards: Vec<_> = ui
        .platforms
        .iter()
        .filter_map(newest)
        .map(|item| {
            let what = request(ui, &item.what);
            let name = sender(ui, store, item).to_owned();
            let when = ago(ui, item.at);
            let label = spoken([name.as_str(), &what, &when]);
            let card = platform_card(item.platform)
                .child(sender_avatar(item, ui, store).sized(AvatarSize::Small))
                .child(
                    title_and_detail(name, what)
                        .pill(platform_name_pill(item.platform))
                        .trail(format!(" · {when}")),
                );
            let id = format!("invite {}", Key::new(item.platform, &item.id));
            leading(card, id, label, PageId::Inbox, store)
        })
        .collect();
    let all = see_all(
        "all-invites",
        fill(ui.say(SEE_ALL), invites.len()),
        PageId::Inbox,
        store,
    );
    let section = section(ui.say(INVITES));
    if cards.is_empty() {
        let sources = Sources::live(sources::INBOX, ui, store, now);
        // The top of the page says where VRX has heard nothing for a while.
        let is_gone = !sources::out_of_touch(ui, store, now).is_empty();
        let nothing = ("loading-invites", NO_INVITES);
        return if is_gone {
            None
        } else {
            without(section, nothing, &sources, ui, store)
        };
    }
    Some(section.action(all).child(card_row().children(cards)))
}

/// The busiest worlds, one from each platform before a second from any.
fn popular<'a>(ui: &'a Ui, store: &'a Store) -> Option<Tile<'a>> {
    let shown = ui.platforms.iter().filter(|one| ui.shows(*one));
    let list = |platform| store.data.lists.get(&(platform, WorldList::Popular));
    let worlds = in_turns(shown.filter_map(list));
    let popular = section(ui.say(POPULAR));
    if worlds.is_empty() {
        let question = Question::Worlds(WorldList::Popular);
        let sources = Sources::of(&question, sources::WORLDS, ui, store);
        let loading = "loading-popular";
        return if sources.is_loading() {
            whole(Some(popular.child(loading_rows(loading, FEW))))
        } else {
            whole(without(popular, (loading, NO_WORLDS), &sources, ui, store))
        };
    }
    Some(Box::new(move |width| {
        let count = worlds.len().min(width.fit());
        let worlds = worlds.into_iter();
        let popular = if is_compact(DashboardSection::Popular, store) {
            let cards = worlds.filter_map(|key| popular_card(key, ui, store));
            popular.children(cards.take(FEW))
        } else {
            let shown = Shown::on_card(width.each(count));
            let cards = worlds.filter_map(|key| world_card(key, shown, ui, store));
            popular.child(picture_row(cards.take(count)))
        };
        popular.into_any_element()
    }))
}

fn popular_card(key: &Key, ui: &Ui, store: &Store) -> Option<BarCard> {
    let world = store.data.world(key)?;
    let details = Details::World(key.clone());
    let open = move |_: &_, _: &mut Window, cx: &mut App| Store::open(cx, details.clone());
    let picture = world.picture.as_deref();
    let picture = store.pictures.get(world.platform, picture, Shown::Large);
    let card = bar_card(world.name.clone(), world.platform)
        .picture(picture)
        .control(plain_pill(ui.say(VIEW_ROOMS)).on_picture())
        .control(platform_name_pill(world.platform).on_picture())
        .on_press(format!("popular {key}"), open);
    // Not every platform says it with a list.
    Some(match store.data.people_in(key) {
        Some(count) => card.figure(number(count), ui.say(PEOPLE)),
        None => card,
    })
}

/// The busiest rooms where there is no place for all: one from each platform first. The
/// busier one still comes first.
fn some_of<'a, 'b>(rooms: &'b [HotRoom<'a>], count: usize) -> Vec<&'b HotRoom<'a>> {
    let is_first = |place: usize| {
        let platform = rooms[place].platform();
        rooms[..place]
            .iter()
            .all(|room| room.platform() != platform)
    };
    let (first, rest): (Vec<_>, Vec<_>) = (0..rooms.len()).partition(|place| is_first(*place));
    let mut some: Vec<_> = first.into_iter().chain(rest).take(count).collect();
    some.sort_unstable();
    some.into_iter().map(|place| &rooms[place]).collect()
}

/// `help` opens and closes what the section says about itself.
fn hot<'a>(
    help: RoundButton,
    is_open: bool,
    places: Places,
    ui: &'a Ui,
    store: &'a Store,
) -> Option<Tile<'a>> {
    let rooms = store.data.hot_rooms(ui, store.settings.hot_least);
    let section = section(ui.say(HOT))
        .control(least_friends(ui, store))
        .control(help)
        .children(answer(is_open, ui));
    if rooms.is_empty() {
        // With the usual number there would be some, so the way to change it stays.
        let is_choosy = !store.data.hot_rooms(ui, HOT_USUAL).is_empty();
        return whole(match places {
            Places::Loading => Some(section.child(loading_rows("loading-hot", 1))),
            Places::InPart if is_choosy => Some(section),
            Places::InPart | Places::Missing => None,
            Places::Known if is_choosy => Some(section.child(note(ui.say(NOTHING_HOT)))),
            Places::Known => empty(section, NOTHING_HOT, ui, store),
        });
    }
    Some(Box::new(move |width| {
        let all = fill(ui.say(SEE_ALL), rooms.len());
        let section = section.action(see_all("all-hot", all, PageId::Hot, store));
        let section = if is_compact(DashboardSection::Hot, store) {
            let rooms = some_of(&rooms, FEW).into_iter();
            section.children(rooms.map(|room| hot_card(room, ui, store)))
        } else {
            let rooms = some_of(&rooms, width.sharing());
            let shown = Shown::on_card(width.each(rooms.len()));
            let rooms = rooms.into_iter().map(|room| Together::of(room, ui));
            section.child(picture_row(
                rooms.map(|room| together_card(&room, shown, ui, store)),
            ))
        };
        section.into_any_element()
    }))
}

fn hot_card(room: &HotRoom<'_>, ui: &Ui, store: &Store) -> BarCard {
    let (place, platform) = (room.place, room.platform());
    let world_key = room.world();
    let id = format!("hot {world_key} {}", place.instance_id);
    let details = Details::Room {
        world: world_key,
        room: place.instance_id.clone(),
    };
    let mut friends = room.friends.iter();
    let joinable = friends.find(|(friend, _)| friend.joinable_place().is_some());
    let joined = joinable.map(|(friend, _)| {
        let destination = Destination::together(friend, place);
        let join = move |_: &_, _: &mut Window, cx: &mut App| Store::join(cx, destination.clone());
        let label = spoken([ui.say(JOIN), &friend.name, world(ui, place)]);
        instance_pill(place.access).on_press(format!("join {id}"), label, join)
    });
    let picture = store.data.world_picture(&room.world());
    bar_card(world(ui, place).to_owned(), platform)
        .picture(store.pictures.get(platform, picture, Shown::Large))
        .figure("", room.names(ui))
        .control(
            joined
                .unwrap_or_else(|| instance_pill(place.access))
                .on_picture(),
        )
        .control(platform_name_pill(platform).on_picture())
        .on_press(id, move |_, _, cx| Store::open(cx, details.clone()))
}

fn is_compact(section: DashboardSection, store: &Store) -> bool {
    store.settings.compact.contains(&section)
}

/// Something that looks the same however much room there is.
fn whole<'a>(piece: Option<impl IntoElement>) -> Option<Tile<'a>> {
    let piece = piece?.into_any_element();
    Some(Box::new(move |_| piece))
}

/// What stands for the sections while the user moves them around.
fn arranged(ui: &Ui, store: &Store) -> Section {
    let settings = &store.settings;
    let blocks = &settings.dashboard;
    let all: Vec<_> = blocks.iter().map(|block| block.section).collect();
    let order = order("dashboard", blocks.len(), move |from, to, _, cx| {
        Store::change_settings(cx, |settings| settings.move_section(&all, from, to));
    });
    let cards = blocks.iter().enumerate().map(|(index, block)| {
        let section = block.section;
        let widen = move |share, _: &mut _, cx: &mut App| {
            Store::change_settings(cx, |settings| {
                change_block(settings, section, |block| block.share = share);
            });
        };
        let is_off = settings.hidden_sections.contains(&section);
        let compact = section.can_be_compact();
        let compact = compact.then(|| compact_switch(section, ui, store));
        // One that is as wide as the row leaves no room.
        let fills = block.share != Share::Full;
        let fills = fills.then(|| fill_switch(block, ui));
        let id = format!("arranged {section:?}");
        let name = ui.say(section.label());
        arranged_card(id, name, (&order, index), block.share, widen)
            .pill(is_off.then(|| plain_pill(ui.say(OFF))))
            .children(fills)
            .children(compact)
    });
    section(ui.say(ARRANGE))
        .child(note(ui.say(ARRANGE_HINT)))
        .child(arranged_tiles(&order, cards))
        .child(arrange::ending(ui, store))
}

fn launch(ui: &Ui, store: &Store) -> Columns {
    let shown = ui.platforms.iter().filter(|one| ui.shows(*one));
    wide_columns().children(shown.map(|platform| {
        let is_busy = store.play.is_busy(platform);
        let words = if is_busy { STARTING } else { LAUNCH };
        let label = fill(ui.say(words), platform.info().name);
        launch_button(platform, label, move |_, _, cx| Play::launch(cx, platform))
    }))
}

impl Render for Dashboard {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let ui = cx.global::<Ui>();
        let store = Store::of(cx);
        let page = page_with_top(PageId::Dashboard, cx);
        let page = page.on_right_press(|at, _, cx| Store::offer_order(cx, at, None));
        if store.arranging {
            return page.child(glass_panel().child(arranged(ui, store)));
        }
        let hidden = &store.settings.hidden_sections;
        let is_shown = |section: &DashboardSection| !hidden.contains(section);
        let sources = Sources::friends(sources::FRIENDS, ui, store);
        if let Some(connect) = sources.connect(Icon::Dashboard, ui) {
            // A game can start without VRX knowing whose it is.
            let launch = is_shown(&DashboardSection::Launch).then(|| launch(ui, store));
            return page.child(glass_panel().children(launch).child(connect));
        }
        let now = cx.background_executor().now();
        let places = sources.places(store, now);
        let blocks = store.settings.dashboard.iter();
        let blocks = blocks.filter(|block| is_shown(&block.section));
        let sections = blocks.filter_map(|block| {
            let tile = match block.section {
                DashboardSection::Numbers => {
                    let numbers = || numbers(&sources, places, ui, store);
                    whole(sources.is_here().then(numbers))
                }
                DashboardSection::Launch => whole(Some(launch(ui, store))),
                DashboardSection::Wearing => whole(wearing(ui, store)),
                DashboardSection::Invites => whole(invites(now, ui, store)),
                DashboardSection::Popular => popular(ui, store),
                // Before friends are here, nobody knows that nothing is hot.
                DashboardSection::Hot if !sources.is_here() => None,
                DashboardSection::Hot => {
                    let help = help(self.explaining, ui).sized(RoundSize::Small);
                    let help = help.on_press(cx.listener(|page, _, _, cx| {
                        page.explaining = !page.explaining;
                        cx.notify();
                    }));
                    hot(help, self.explaining, places, ui, store)
                }
            };
            let width = Width {
                share: block.share,
                fills: block.fills,
            };
            Some((block.section, (width, tile?)))
        });
        let (shown, sections): (Vec<_>, Vec<_>) = sections.unzip();
        let shown: Rc<[DashboardSection]> = shown.into();
        let sections = tiles(sections, window).on_right_press(move |index, at, _, cx| {
            let shown = shown.clone();
            Store::offer_order(cx, at, Some(PointedAt { shown, index }));
        });
        let mut notices = sources.notices(ui);
        notices.extend(sources::unseen(ui, store, now));
        let notices = (!notices.is_empty()).then(|| stack().children(notices));
        let loading = !sources.is_here() && sources.is_loading();
        let loading = loading.then(|| loading_rows("loading", 2));
        let settings = button("dashboard-settings", ui.say(page_name(PageId::Settings)))
            .kind(ButtonKind::Quiet)
            .sized(ControlSize::Small)
            .on_press(|_, _, cx| Store::go_to(cx, SettingsTab::Dashboard));
        page.child(
            glass_panel()
                .children(notices)
                .child(sections)
                .children(loading)
                .child(toolbar().at_end(settings)),
        )
    }
}

#[cfg(test)]
mod tests {
    use vrx_core::{AccessTier, Place, Platform};

    use super::*;

    #[test]
    fn where_two_fit_each_platform_has_its_busiest_room() {
        let place = |(number, platform): (usize, &Platform)| Place {
            world_id: String::new(),
            world: String::new(),
            instance_id: number.to_string(),
            access: AccessTier::Public.on(*platform),
        };
        let [one, other] = [&Platform::ALL[0], &Platform::ALL[1]];
        let places: Vec<Place> = [one, one, other, one]
            .into_iter()
            .enumerate()
            .map(place)
            .collect();
        let rooms: Vec<HotRoom<'_>> = places
            .iter()
            .map(|place| HotRoom {
                place,
                friends: Vec::new(),
            })
            .collect();
        let shown = |count| -> Vec<&str> {
            let some = some_of(&rooms, count).into_iter();
            some.map(|room| room.place.instance_id.as_str()).collect()
        };
        assert_eq!(shown(1), ["0"]);
        assert_eq!(shown(2), ["0", "2"]);
        assert_eq!(shown(3), ["0", "1", "2"]);
        assert_eq!(shown(9), ["0", "1", "2", "3"]);
    }
}
