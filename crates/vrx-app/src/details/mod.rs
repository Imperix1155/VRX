//! The drawers and sheets that open beside or over a page, one per file.

mod account;
mod avatar;
mod group;
mod note;
mod person;
mod room;
mod world;

use gpui::{AnyView, App, AppContext, Window};
use vrx_core::Platform;
use vrx_platforms::LinkTo;
use vrx_ui::{
    Ui,
    kit::*,
    labels::{Words, words},
};

use crate::store::{Details, Store};

const COPY_LINK: Words = words("Copy link", "リンクをコピー");

/// Opens the view for `details`. It lives until something else is opened.
pub fn open(details: &Details, window: &mut Window, cx: &mut App) -> AnyView {
    match details {
        Details::Person(key) => cx
            .new(|cx| person::PersonDetails::new(key.clone(), window, cx))
            .into(),
        Details::Stranger(key) => cx.new(|_| person::StrangerDetails::new(key.clone())).into(),
        Details::World(key) => cx.new(|_| world::WorldDetails::new(key.clone())).into(),
        Details::Room { world, room } => cx
            .new(|_| room::RoomDetails::new(world.clone(), room.clone()))
            .into(),
        Details::Group(key) => cx.new(|_| group::GroupDetails::new(key.clone())).into(),
        Details::Avatar(key) => cx.new(|_| avatar::AvatarDetails::new(key.clone())).into(),
    }
}

/// The ID a platform gave something, with a button that copies it.
fn with_id(facts: Facts, name: Words, id: &str, ui: &Ui) -> Facts {
    facts.fact_to_copy(ui.say(name), id.to_owned(), |id, _, cx| {
        Store::copy(cx, id.into());
    })
}

/// Copies links that somebody else can open, one on each line. `None` when VRX has
/// none.
fn copy_link<'a>(
    to: impl IntoIterator<Item = (Platform, LinkTo<'a>)>,
    ui: &Ui,
    store: &Store,
) -> Option<RoundButton> {
    let links = to.into_iter().filter_map(|(platform, to)| {
        let adapter = store.accounts.adapter(platform)?;
        adapter.link_to(to)
    });
    let links: Vec<String> = links.collect();
    if links.is_empty() {
        return None;
    }
    let links = links.join("\n");
    let button = round_button("copy-link", Icon::Link, ui.say(COPY_LINK));
    Some(button.on_press(move |_, _, cx| Store::copy(cx, links.clone())))
}
