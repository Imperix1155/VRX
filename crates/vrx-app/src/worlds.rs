//! How a world looks, and how a Join looks, on every page that has one.

use gpui::{ImageSource, Window};
use vrx_ui::{Ui, kit::*, labels::fill};

use crate::{
    data::{Key, Named},
    pictures::Shown,
    play::{Destination, Lead},
    store::{Details, Store},
    words::{COUNT_UNKNOWN, JOIN, JOINING, PEOPLE_COUNT, UNKNOWN_WORLD, VIEW_ROOMS, number},
};

pub fn world_picture(key: &Key, store: &Store) -> Option<ImageSource> {
    let (platform, _) = key.split()?;
    let address = store.data.world_picture(key);
    store.pictures.get(platform, address, Shown::Large)
}

/// How large their pictures are in a grid that grows with the page.
pub fn in_a_grid(window: &Window) -> Shown {
    let row = row_width(window);
    Shown::on_card(row.each(row.growing()))
}

/// Goes there, and says so while the game is on its way.
pub fn join_button(id: String, to: Destination, ui: &Ui, store: &Store) -> Button {
    let is_busy = store.play.is_busy(to.platform());
    let words = ui.say(if is_busy { JOINING } else { JOIN });
    let toward = match &to.lead {
        Lead::Room { name, .. } | Lead::Friend { name, .. } | Lead::Together { name, .. } => name,
        Lead::Invite { from, .. } => from,
    };
    button(id, words)
        .named(spoken([words, toward.as_str(), to.place.world.as_str()]))
        .kind(ButtonKind::Join)
        .off(is_busy)
        .on_press(move |_, _, cx| Store::join(cx, to.clone()))
}

/// How many people are in a world, in words.
pub fn people_in(world: &Key, ui: &Ui, store: &Store) -> String {
    match store.data.people_in(world) {
        Some(count) => fill(ui.say(PEOPLE_COUNT), number(count)),
        None => ui.say(COUNT_UNKNOWN).to_owned(),
    }
}

/// Pressing it opens the world's details, with its rooms.
pub fn world_card(key: &Key, shown: Shown, ui: &Ui, store: &Store) -> Option<PictureCard> {
    let world = store.data.world(key)?;
    let named = Named {
        name: world.name.clone(),
        picture: world.picture.clone(),
    };
    named_world_card(key, &named, shown, ui, store)
}

/// The same for one that VRX may know only this much of.
pub fn named_world_card(
    key: &Key,
    named: &Named,
    shown: Shown,
    ui: &Ui,
    store: &Store,
) -> Option<PictureCard> {
    let (platform, _) = key.split()?;
    let picture = named.picture.as_deref();
    let picture = store.pictures.get(platform, picture, shown);
    let details = Details::World(key.clone());
    let name = match named.name.as_str() {
        "" => ui.say(UNKNOWN_WORLD),
        name => name,
    };
    let card = picture_card(name.to_owned(), people_in(key, ui, store))
        .picture(picture)
        .platform(platform)
        .action(ui.say(VIEW_ROOMS))
        .on_press(format!("world {key}"), move |_, _, cx| {
            Store::open(cx, details.clone());
        });
    Some(card)
}
