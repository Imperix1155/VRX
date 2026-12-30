//! The Groups page: the groups the user belongs to.

use std::rc::Rc;

use gpui::{Context, IntoElement, ParentElement, Render, Window};
use vrx_core::{Group, name_order};
use vrx_ui::{
    Ui,
    kit::{self, *},
    labels::{Words, fill, words},
};

use super::{
    page_with_top,
    sources::{self, Sources, refresh},
};
use crate::{
    asks::Question,
    data::Key,
    pictures::Shown,
    store::{Details, PageId, Store},
    words::{MEMBER_ROLE, OWNER_ROLE},
};

const HINT: Words = words(
    "The groups you belong to. View only.",
    "参加しているグループ。表示のみです。",
);
const YOURS: Words = words("Your groups", "参加しているグループ");
const ONE: Words = words("{} group", "{}件");
const COUNT: Words = words("{} groups", "{}件");
const EMPTY: Words = words(
    "You aren’t in any groups yet.",
    "まだどのグループにも参加していません。",
);
const NOT_ALL: Words = words(
    "Some groups could not be shown.",
    "一部のグループを表示できませんでした。",
);

/// How many empty cards show while the groups are on their way.
const CARDS: usize = 3;

pub struct Groups;

fn card(group: &Group, ui: &Ui, store: &Store) -> PictureCard {
    let key = Key::new(group.platform, &group.id);
    let role = ui.say(if group.owned { OWNER_ROLE } else { MEMBER_ROLE });
    let detail = match &group.code {
        Some(code) => format!("{role} · {code}"),
        None => role.to_owned(),
    };
    let picture = |address: &Option<String>, shown| {
        let address = address.as_deref();
        store.pictures.get(group.platform, address, shown)
    };
    let icon = picture(&group.icon, Shown::Small);
    picture_card(group.name.clone(), detail)
        .picture(picture(&group.picture, Shown::Large))
        .platform(group.platform)
        .emblem(emblem(group.name.clone(), icon))
        .on_press(format!("group {key}"), move |_, _, cx| {
            Store::open(cx, Details::Group(key.clone()));
        })
}

impl Render for Groups {
    fn render(&mut self, _window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let ui = cx.global::<Ui>();
        let store = Store::of(cx);
        let page = page_with_top(PageId::Groups, cx);
        let sources = Sources::of(&Question::Groups, sources::GROUPS, ui, store);
        if let Some(connect) = sources.connect(Icon::Groups, ui) {
            return page.child(glass_panel().child(connect));
        }
        let shown = ui.platforms.iter().filter(|platform| ui.shows(*platform));
        let lists: Vec<_> = shown
            .filter_map(|platform| store.data.groups.get(&platform))
            .collect();
        let not_all = lists.iter().any(|list| !list.is_all);
        let not_all = not_all.then(|| note(ui.say(NOT_ALL)).spoken());
        let mut groups: Vec<&Group> = lists.iter().flat_map(|list| &list.first).collect();
        groups.sort_by_cached_key(|group| name_order(&group.name));
        let groups = groups.into_iter();
        let groups: Rc<[Key]> = groups
            .map(|group| Key::new(group.platform, &group.id))
            .collect();
        let count = groups.len();
        let head = toolbar()
            .child(page_note(ui.say(HINT)))
            .at_end(refresh(ui, store));
        let content = stack().child(head).children(sources.notices(ui));
        let content = if count > 0 {
            let words = if count == 1 { ONE } else { COUNT };
            // Only the ones in sight ask for their pictures.
            let cards = long_card_grid(groups, |key, _, cx| {
                let (ui, store) = (cx.global::<Ui>(), Store::of(cx));
                let group = store.data.my_group(key);
                group.map_or_else(|| picture_card("", ""), |group| card(group, ui, store))
            });
            content.child(
                kit::group(ui.say(YOURS))
                    .note(fill(ui.say(words), count))
                    .children(not_all)
                    .child(cards),
            )
        } else if sources.is_loading() {
            content.child(loading_cards("loading", CARDS))
        } else {
            let nothing = || match not_all {
                Some(not_all) => not_all.into_any_element(),
                None => empty_state(Icon::Groups, ui.say(EMPTY), "").into_any_element(),
            };
            content.children(sources.is_all_here().then(nothing))
        };
        page.child(glass_panel().child(content))
    }
}
