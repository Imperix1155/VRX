//! A world's details, in a sheet over the page.

use std::{rc::Rc, time::SystemTime};

use gpui::{AnyElement, App, Context, IntoElement, ParentElement, Render, Window};
use vrx_core::{Door, FavoriteKind, Feature, Place, Rating, Room};
use vrx_platforms::LinkTo;
use vrx_ui::{
    Ui,
    kit::*,
    labels::{self, Words, fill, words},
    tokens::ControlSize,
};

use super::{copy_link, with_id};
use crate::{
    acts::Acts,
    asks::{Answer, Asks, Question},
    data::{Key, Named},
    favorites,
    pages::say_not_again,
    play::{Destination, Lead},
    store::{Details, Popup, Store},
    words::{
        COMMA, COUNT_UNKNOWN, CREATOR, REFRESH, REFRESHING, UNKNOWN_WORLD, ago, number,
        people_out_of, region,
    },
    worlds::{join_button, people_in, world_picture},
};

const ROOMS: Words = words("Visible public rooms", "表示可能なパブリックルーム");
const NO_ROOMS: Words = words(
    "No visible public rooms are available.",
    "表示可能なパブリックルームはありません。",
);
const ROOMS_FAILED: Words = words(
    "Visible public rooms could not load.",
    "表示可能なパブリックルームを読み込めませんでした。",
);
const SOME_ROOMS: Words = words(
    "Only some visible public rooms are available.",
    "表示可能なパブリックルームの一部のみを表示しています。",
);
const UNCHECKED: Words = words(
    "VRX has not looked at all of its rooms yet.",
    "まだすべてのルームを確認していません。",
);
const FULL: Words = words("Full", "満員");
const RESTRICTED: Words = words("Restricted", "制限中");
const ROOM: Words = words("Room {}", "ルーム {}");
const ABOUT: Words = words("About this world", "このワールドについて");
const TAGS: Words = words("Tags", "タグ");
const CAPACITY: Words = words("Room size", "ルームの定員");
const PEOPLE_NOW: Words = words("People now", "現在の人数");
const REGIONS: Words = words("Room regions", "ルームのリージョン");
const ID: Words = words("World ID", "ワールド ID");
const CHECKED: Words = words("Last checked", "最終確認");
const STAR: Words = words("Add to favorite worlds", "お気に入りのワールドに追加");
const UNSTAR: Words = words(
    "Remove from favorite worlds",
    "お気に入りのワールドから外す",
);

const SET_HOME: Words = words("Set as home world", "ホームワールドに設定");
const SETTING_HOME: Words = words("Setting…", "設定中…");
const IS_HOME: Words = words("Your home world", "あなたのホームワールド");
const RATING: Words = words("Your rating of this world", "このワールドへのあなたの評価");
const LOADING_RATING: Words = words("Loading your rating…", "あなたの評価を読み込み中…");
const SAVING_RATING: Words = words("Saving your rating…", "評価を保存しています…");
const NO_RATING: Words = words("Couldn’t load your rating.", "評価を読み込めませんでした。");

/// How many empty rows show while the rooms are on their way.
const ROWS: usize = 3;

pub struct WorldDetails {
    key: Key,
}

impl WorldDetails {
    pub const fn new(key: Key) -> Self {
        Self { key }
    }
}

/// What a room is called: its own title, or its id.
pub fn room_name(room: &Room, ui: &Ui) -> String {
    match &room.title {
        Some(title) => title.clone(),
        None => fill(ui.say(ROOM), &room.id),
    }
}

/// A Join to one of a world's rooms, or a word on why there is none.
pub fn room_join(id: String, world: &Key, room: &Room, ui: &Ui, store: &Store) -> Option<Button> {
    if !room.access.can_be_joined() {
        return None;
    }
    let shut = |words: Words| {
        button(id.clone(), ui.say(words))
            .named(spoken([ui.say(words), &room_name(room, ui)]))
            .kind(ButtonKind::Join)
            .off(true)
    };
    match store.data.door(world, room) {
        Door::Shut => return Some(shut(RESTRICTED)),
        Door::Full => return Some(shut(FULL)),
        Door::Unknown | Door::Open => {}
    }
    let (_, world_id) = world.split()?;
    let destination = Destination {
        lead: Lead::Room {
            name: room_name(room, ui),
            people: room.people,
        },
        place: Place {
            world_id: world_id.to_owned(),
            world: store.data.world_name(world).unwrap_or_default().to_owned(),
            instance_id: room.id.clone(),
            access: room.access,
        },
    };
    Some(join_button(id, destination, ui, store))
}

fn room_row(world: &Key, room: &Room, ui: &Ui, store: &Store) -> Surface {
    let count = match room.people {
        Some(count) => people_out_of(ui, count, store.data.capacity(world, room)),
        None => ui.say(COUNT_UNKNOWN).to_owned(),
    };
    let region = room.region.as_deref().map(|code| region(ui, code));
    let host = store.host(world, &room.id);
    let host = host.map(|group| group.name.as_str());
    let detail: Vec<&str> = [Some(count.as_str()), region, host]
        .into_iter()
        .flatten()
        .collect();
    let name = room_name(room, ui);
    let id = format!("room {}", room.id);
    let join = room_join(format!("join {id}"), world, room, ui, store);
    let details = Details::Room {
        world: world.clone(),
        room: room.id.clone(),
    };
    let access = labels::access(room.access, ui.access_words, ui.language);
    let label = spoken(
        [name.as_str(), access]
            .into_iter()
            .chain(detail.iter().copied()),
    );
    platform_row(room.access.platform)
        .child(title_and_detail(name, detail.join(" · ")))
        .child(instance_pill(room.access))
        .children(join.map(|join| join.sized(ControlSize::Small)))
        .on_press(id, label, move |_, _, cx| Store::open(cx, details.clone()))
}

/// What the user thinks of a world, where they can say that. Pressing what is chosen
/// takes it back.
fn rating(world: &Key, ui: &Ui, store: &Store) -> Option<Toolbar> {
    let (platform, id) = world.split()?;
    if !platform.supports(Feature::WorldVoting) {
        return None;
    }
    let known = store.data.ratings.get(world).copied();
    let is_busy = store.acts.is_rating(world);
    let answer = store
        .asks
        .answer(platform, &Question::Rating(id.to_owned()));
    let says = match (known, answer) {
        _ if is_busy => SAVING_RATING,
        (Some(_), _) => RATING,
        (None, Answer::Failed(_)) => NO_RATING,
        (None, Answer::Loading | Answer::Here(_)) => LOADING_RATING,
    };
    let chosen = known.flatten();
    let button = |rating: Rating, icon: Icon, [plain, picked]: [Words; 2]| {
        let is_chosen = chosen == Some(rating);
        let world = world.clone();
        button(
            format!("rate {rating:?}"),
            ui.say(if is_chosen { picked } else { plain }),
        )
        .sized(ControlSize::Small)
        .icon(icon)
        .chosen(is_chosen)
        .off(is_busy || known.is_none())
        .on_press(move |_, _, cx| {
            Acts::rate(cx, world.clone(), (!is_chosen).then_some(rating));
        })
    };
    let like = [words("Like", "いいね"), words("Liked", "いいね済み")];
    let dislike = [
        words("Dislike", "よくない"),
        words("Disliked", "よくない済み"),
    ];
    Some(
        toolbar()
            .child(note(ui.say(says)))
            .at_end(button(Rating::Like, Icon::Like, like))
            .at_end(button(Rating::Dislike, Icon::Dislike, dislike)),
    )
}

/// Makes it the world that the game starts in, after asking.
fn home_button(world: &Key, name: &str, ui: &Ui, store: &Store) -> Button {
    let is_busy = store.acts.is_setting_home(world);
    let asks = Popup::SetHome {
        world: world.clone(),
        name: name.to_owned(),
    };
    let is_home = store.acts.is_home(world);
    let words = match (is_busy, is_home) {
        (true, _) => SETTING_HOME,
        (false, true) => IS_HOME,
        (false, false) => SET_HOME,
    };
    button("set-home", ui.say(words))
        .icon(Icon::Home)
        .off(is_busy || is_home)
        .on_press(move |_, _, cx| Store::ask(cx, asks.clone()))
}

/// Asks for the world once more, while its platform is there to ask.
fn refresh(world: &Key, question: &Question, ui: &Ui, store: &Store) -> Option<Button> {
    let (platform, _) = world.split()?;
    store.links.list(platform)?;
    let is_busy = store.asks.is_on_its_way(platform, question);
    let has_failed = store.asks.answer(platform, question).has_failed();
    let world = world.clone();
    let button = button(
        "refresh-world",
        ui.say(if is_busy { REFRESHING } else { REFRESH }),
    );
    let button = button.kind(ButtonKind::Plain).sized(ControlSize::Small);
    Some(button.off(is_busy).on_press(move |_, _, cx| {
        if !Asks::world_anew(cx, &world) {
            say_not_again(cx, has_failed);
        }
    }))
}

impl Render for WorldDetails {
    fn render(&mut self, _window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let ui = cx.global::<Ui>();
        let store = Store::of(cx);
        let details = sheet("world", |_, _, cx| Store::close_top(cx));
        let Some((platform, id)) = self.key.split() else {
            return details;
        };
        // A favorite opens before the platform has said anything about it.
        let world = store.data.world(&self.key);
        let account = store.keeper(&self.key);
        let mine = account.as_ref().and_then(|it| store.personal(it));
        let favorite = mine.and_then(|mine| mine.favorite_worlds.get(&self.key));
        let name = store.data.world_name(&self.key);
        let name = name.or_else(|| Some(favorite?.name.as_str()));
        let picture = store.data.world_picture(&self.key);
        let picture = picture.or_else(|| favorite?.picture.as_deref());
        let named = name.map(|name| Named {
            name: name.to_owned(),
            picture: picture.map(str::to_owned),
        });
        let name = name.unwrap_or(ui.say(UNKNOWN_WORLD)).to_owned();
        let home = account.is_some();
        let home = home.then(|| home_button(&self.key, &name, ui, store));
        let banner = sheet_banner(name.clone(), people_in(&self.key, ui, store))
            .picture(world_picture(&self.key, store))
            .pill(platform_name_pill(platform));

        let (known, is_all) = store.data.public_rooms(&self.key);
        let rows = known.iter();
        let rows: Vec<_> = rows
            .map(|room| room_row(&self.key, room, ui, store))
            .collect();
        let question = Question::World(id.to_owned());
        let answer = store.asks.answer(platform, &question);
        let is_empty = rows.is_empty();
        let again = refresh(&self.key, &question, ui, store);
        let rooms = group(ui.say(ROOMS)).action(again);
        let rooms = rooms.child(list().children(rows));
        // Those that VRX is asking about, and may list in a moment.
        let coming = store.asks.rooms_on_their_way(&self.key, &store.data);
        let rooms = match answer {
            Answer::Loading if is_empty => rooms.child(loading_rows("loading", ROWS)),
            Answer::Failed(_) | Answer::Here(Some(_)) => rooms.child(warning(ui.say(ROOMS_FAILED))),
            Answer::Here(None) if coming > 0 => rooms.child(loading_rows("loading", coming)),
            Answer::Here(None) => {
                let says = match (is_all, is_empty) {
                    (true, false) => None,
                    (true, true) => Some(NO_ROOMS),
                    (false, false) => Some(SOME_ROOMS),
                    (false, true) => Some(UNCHECKED),
                };
                rooms.children(says.map(|words| note(ui.say(words)).spoken()))
            }
            Answer::Loading => rooms,
        };

        let regions = known.iter();
        let regions = regions.filter_map(|room| Some(region(ui, room.region.as_deref()?)));
        let mut regions: Vec<&str> = regions.collect();
        regions.sort_unstable();
        regions.dedup();
        let some = |words: String| (!words.is_empty()).then_some(words);
        let checked = store.asks.answered_at(platform, &question).map(|at| {
            let passed = cx.background_executor().now().duration_since(at);
            ago(ui, SystemTime::now() - passed)
        });
        // Where only the rooms say their size, they speak for the world if they agree.
        let mut sizes = known.iter().filter_map(|room| room.capacity);
        let size = sizes
            .next()
            .filter(|size| sizes.all(|other| other == *size));
        let about = world.map(|world| {
            let comma = ui.say(COMMA);
            let facts = facts()
                .fact(ui.say(CREATOR), world.creator.clone())
                .fact(ui.say(TAGS), some(world.tags.join(comma)))
                .fact(ui.say(CAPACITY), world.capacity.or(size).map(number))
                .fact(
                    ui.say(PEOPLE_NOW),
                    store.data.people_in(&self.key).map(number),
                )
                .fact(ui.say(REGIONS), some(regions.join(comma)))
                .fact(ui.say(CHECKED), checked);
            let facts = with_id(facts, ID, &world.id, ui);
            group(ui.say(ABOUT)).child(glass_card().child(facts))
        });

        let starred = favorite.is_some();
        let key = self.key.clone();
        let favorite = favorites::About {
            kind: FavoriteKind::World,
            name: &name,
            accounts: vec![key.clone()],
            is_starred: starred,
            words: if starred { UNSTAR } else { STAR },
            followed_by: 0,
        };
        let star = named.zip(account).map(|(named, account)| {
            let toggle = move |cx: &mut App| {
                Store::change_personal(cx, &account, |mine| {
                    let favorites = &mut mine.favorite_worlds;
                    if favorites.remove(&key).is_none() {
                        favorites.insert(key.clone(), named.clone());
                    }
                });
            };
            favorites::star(&favorite, Rc::new(toggle), ui, store)
        });
        let copy = copy_link([(platform, LinkTo::World(id))], ui, store);
        let copy = copy.map(IntoElement::into_any_element);
        let buttons: Vec<AnyElement> = copy.into_iter().chain(star).collect();
        let details = if buttons.is_empty() && home.is_none() {
            details
        } else {
            let foot = toolbar().children(home);
            details.foot(buttons.into_iter().fold(foot, Toolbar::at_end))
        };
        details
            .named(name.clone())
            .banner(banner)
            .children(rating(&self.key, ui, store))
            .children(world.and_then(|world| world.about.clone()).map(note))
            .child(rooms)
            .children(about)
    }
}
