//! The Hot Instances page: places where several friends are together.

use std::rc::Rc;

use gpui::{Context, IntoElement, ParentElement, Render, Window};
use vrx_core::Place;
use vrx_ui::{
    Ui,
    kit::*,
    labels::{Words, fill, words},
};

use super::{
    page_with_top,
    sources::{self, Sources},
};
use crate::{
    data::{HotRoom, Key},
    pictures::Shown,
    settings::{HOT_FEWEST, HOT_MOST},
    store::{Details, PageId, Store},
    words::{NOTHING_HOT, world},
    worlds::in_a_grid,
};

const LEAST: Words = words("Min. friends", "最少フレンド数");
const HELP: Words = words("About this number", "この人数について");
const WHAT_IT_IS: Words = words(
    "Hot Instances show friends together in the same instance. Only friends in the game whose \
     location is visible count, and each platform is counted on its own. The Dashboard shows the \
     busiest ones that fit, one from each platform when there is room for two. This page shows \
     all of them, with the most friends first.",
    "ホットインスタンスには、同じインスタンスに集まっているフレンドが表示されます。ゲーム内にいて、\
     居場所が公開されているフレンドだけを、プラットフォームごとに数えます。ダッシュボードには、\
     入る数だけ上位のものを表示します。2件入るときは、各プラットフォームから1件ずつ選びます。\
     このページにはすべてを、フレンドが多い順に表示します。",
);
const HELP_ANSWER: Words = words(
    "Use − and + to set the minimum number of friends from {} to {}. The Dashboard uses it too, \
     and so do alerts for Hot Instances when you turn them on in Settings → Notifications.",
    "−と＋で、表示に必要なフレンドの最小人数を{}〜{}人に設定できます。ダッシュボードにも使われ、\
     「設定」→「通知」でホットインスタンスの通知をオンにすると、その人数にもなります。",
);
const EMPTY_DETAIL: Words = words(
    "When {} or more friends gather in the same instance, it’ll show up here.",
    "{}人以上のフレンドが同じインスタンスにいると、ここに表示されます。",
);

/// How many empty cards show while friends are on their way.
const CARDS: usize = 4;

#[derive(Default)]
pub struct Hot {
    /// The answer behind the question mark is showing.
    explaining: bool,
}

/// An instance, and the names of the friends in it.
pub(super) struct Together {
    place: Place,
    names: String,
}

impl Together {
    pub(super) fn of(room: &HotRoom<'_>, ui: &Ui) -> Self {
        Self {
            names: room.names(ui),
            place: room.place.clone(),
        }
    }
}

pub(super) fn card(together: &Together, shown: Shown, ui: &Ui, store: &Store) -> PictureCard {
    let Together { place, names } = together;
    let platform = place.access.platform;
    let world_key = Key::new(platform, &place.world_id);
    let id = format!("hot {world_key} {}", place.instance_id);
    let picture = store.data.world_picture(&world_key);
    let picture = store.pictures.get(platform, picture, shown);
    let details = Details::Room {
        world: world_key,
        room: place.instance_id.clone(),
    };
    picture_card(world(ui, place).to_owned(), names.clone())
        .picture(picture)
        .platform(platform)
        .pill(instance_pill(place.access))
        .on_press(id, move |_, _, cx| Store::open(cx, details.clone()))
}

/// How many friends make an instance hot.
pub(super) fn least_friends(ui: &Ui, store: &Store) -> impl IntoElement + use<> {
    let (least, bounds) = (store.settings.hot_least, (HOT_FEWEST, HOT_MOST));
    let least = stepper("least", ui.say(LEAST), least, bounds, |least, _, cx| {
        Store::change_settings(cx, |settings| settings.hot_least = least);
    });
    pill_row().child(page_note(ui.say(LEAST))).child(least)
}

/// The question mark, and what it says while it is open.
pub(super) fn help(is_open: bool, ui: &Ui) -> RoundButton {
    round_button("help", Icon::Help, ui.say(HELP)).chosen(is_open)
}

pub(super) fn answer(is_open: bool, ui: &Ui) -> Option<impl IntoElement + use<>> {
    is_open.then(|| {
        let least = fill(&fill(ui.say(HELP_ANSWER), HOT_FEWEST), HOT_MOST);
        stack().child(note(ui.say(WHAT_IT_IS))).child(note(least))
    })
}

impl Render for Hot {
    fn render(&mut self, _window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let ui = cx.global::<Ui>();
        let store = Store::of(cx);
        let page = page_with_top(PageId::Hot, cx);
        let sources = Sources::friends(sources::FRIENDS, ui, store);
        if let Some(connect) = sources.connect(Icon::Hot, ui) {
            return page.child(glass_panel().child(connect));
        }
        let least = store.settings.hot_least;
        let rooms = store.data.hot_rooms(ui, least);
        let rooms: Rc<[Together]> = rooms.iter().map(|room| Together::of(room, ui)).collect();

        let help = help(self.explaining, ui).on_press(cx.listener(|page, _, _, cx| {
            page.explaining = !page.explaining;
            cx.notify();
        }));
        let content = stack()
            .child(toolbar().at_end(least_friends(ui, store)).at_end(help))
            .children(answer(self.explaining, ui))
            .children(sources.notices(ui))
            .children(sources::nobody_seen(ui, store));
        let content = if !rooms.is_empty() {
            let cards = long_card_grid(rooms, |room, window, cx| {
                card(room, in_a_grid(window), cx.global::<Ui>(), Store::of(cx))
            });
            content.child(cards.growing())
        } else if sources.is_all_here() {
            let detail = fill(ui.say(EMPTY_DETAIL), least);
            content.child(empty_state(Icon::Hot, ui.say(NOTHING_HOT), detail))
        } else {
            let loading = sources.is_loading();
            content.children(loading.then(|| loading_cards("loading", CARDS).growing()))
        };
        page.child(glass_panel().child(content))
    }
}
