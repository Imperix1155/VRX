//! The Avatars page: what the user wears, and what they uploaded.

use std::rc::Rc;

use gpui::{Context, IntoElement, ParentElement, Render, Window};
use vrx_core::{Avatar, name_order};
use vrx_ui::{
    Ui,
    kit::*,
    labels::{Words, fill, words},
};

use super::{
    page_with_top,
    sources::{self, Sources, refresh},
};
use crate::{
    asks::{Answer, Question},
    data::Key,
    pictures::Shown,
    store::{Details, PageId, Store},
    words::WEARING_NOW,
};

const UPLOADS: Words = words("Your uploads", "アップロードしたアバター");
const ONE: Words = words("{} avatar", "{}体");
const COUNT: Words = words("{} avatars", "{}体");
const EMPTY: Words = words(
    "You haven’t uploaded any avatars yet.",
    "アップロードしたアバターはまだありません。",
);
const NOT_ALL: Words = words(
    "Some avatars couldn’t be shown.",
    "一部のアバターを表示できませんでした。",
);

const NOT_SAID: Words = words(
    "VRX couldn’t tell which {} avatar you’re wearing.",
    "着用中の{}アバターを確認できませんでした。",
);

/// How many empty cards show while the uploads are on their way.
const CARDS: usize = 6;

pub struct Avatars;

/// `part` keeps the same avatar in two lists apart.
fn card(part: &str, avatar: &Avatar, detail: &str, store: &Store) -> PictureCard {
    let key = Key::new(avatar.platform, &avatar.id);
    let picture = avatar.picture.as_deref();
    let picture = store.pictures.get(avatar.platform, picture, Shown::Large);
    picture_card(avatar.name.clone(), detail.to_owned())
        .picture(picture)
        .platform(avatar.platform)
        .on_press(format!("{part} {key}"), move |_, _, cx| {
            Store::open(cx, Details::Avatar(key.clone()));
        })
}

impl Render for Avatars {
    fn render(&mut self, _window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let ui = cx.global::<Ui>();
        let store = Store::of(cx);
        let page = page_with_top(PageId::Avatars, cx);
        let sources = Sources::of(&Question::Avatars, sources::AVATARS, ui, store);
        if let Some(connect) = sources.connect(Icon::Avatars, ui) {
            return page.child(glass_panel().child(connect));
        }
        // One on each platform, in the platforms' order.
        let shown = || ui.platforms.iter().filter(|one| ui.shows(*one));
        let worn = shown().filter_map(|platform| store.data.worn.get(&platform));
        let worn: Vec<_> = worn
            .map(|avatar| card("worn", avatar, "", store).beside())
            .collect();
        let not_said = shown().filter(|platform| {
            let is_in = store.links.list(*platform).is_some();
            let answer = store.asks.answer(*platform, &Question::Worn);
            is_in && answer != Answer::Loading && !store.data.worn.contains_key(platform)
        });
        let not_said = not_said.map(|one| note(fill(ui.say(NOT_SAID), one.info().name)));
        let not_said: Vec<_> = not_said.collect();
        let wears = !worn.is_empty() || !not_said.is_empty();
        let wearing = group(ui.say(WEARING_NOW))
            .child(card_grid().children(worn))
            .children(not_said);
        let head = stack()
            .child(toolbar().at_end(refresh(ui, store)))
            .children(sources.notices(ui))
            .children(wears.then_some(wearing));

        let lists = shown().filter_map(|platform| store.data.avatars.get(&platform));
        let lists: Vec<_> = lists.collect();
        let not_all = lists.iter().any(|list| !list.is_all);
        let not_all = not_all.then(|| note(ui.say(NOT_ALL)).spoken());
        let mut uploads: Vec<&Avatar> = lists.iter().flat_map(|list| &list.first).collect();
        uploads.sort_by_cached_key(|avatar| name_order(&avatar.name));
        let uploads = uploads.into_iter();
        let uploads: Rc<[Key]> = uploads
            .map(|avatar| Key::new(avatar.platform, &avatar.id))
            .collect();
        let count = uploads.len();
        let panel = glass_panel().child(head);
        let panel = if count > 0 {
            let words = if count == 1 { ONE } else { COUNT };
            let cards = long_card_grid(uploads, |key, _, cx| {
                let (ui, store) = (cx.global::<Ui>(), Store::of(cx));
                let Some(avatar) = store.data.avatar(key) else {
                    return picture_card("", "").small();
                };
                let is_worn = store.data.is_worn(avatar);
                let detail = if is_worn { ui.say(WEARING_NOW) } else { "" };
                card("upload", avatar, detail, store).small()
            });
            panel.child(
                group(ui.say(UPLOADS))
                    .note(fill(ui.say(words), count))
                    .children(not_all)
                    .child(cards.small()),
            )
        } else if sources.is_loading() {
            panel.child(loading_small_cards("loading", CARDS))
        } else {
            let nothing = || match not_all {
                Some(not_all) => not_all.into_any_element(),
                None => empty_state(Icon::Avatars, ui.say(EMPTY), "").into_any_element(),
            };
            panel.children(sources.is_all_here().then(nothing))
        };
        page.child(panel)
    }
}
