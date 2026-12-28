//! Things of different widths, things in an order of one's own, and long lists. Moving
//! something changes nothing here.

use std::rc::Rc;

use gpui::{App, IntoElement, ParentElement, Pixels, Point, Window};
use vrx_core::Signal;
use vrx_ui::{Ui, kit::*, tokens::Share};

/// `on_ask` hears where the other mouse button was pressed.
pub fn page(
    ui: &Ui,
    on_ask: impl Fn(usize, Point<Pixels>, &mut Window, &mut App) + 'static,
    window: &Window,
) -> Page {
    vrx_ui::kit::page("Arranging")
        .child(
            glass_panel()
                .child(group("As wide as they want").child(widths(window).on_right_press(on_ask)))
                .child(group("While somebody arranges them").child(arranged()))
                .child(group("Pages that change places").child(places())),
        )
        .child(
            glass_panel()
                .child(group("Wide buttons").child(wide_columns().children(
                    ui.platforms.iter().map(|platform| {
                        launch_button(platform, platform.info().name, |_, _, _| {})
                    }),
                )))
                .child(group("Pictures in a part of a page").child(picture_row(
                    ["Rooftop Lounge", "Night Market"].map(|name| picture_card(name, "12 people")),
                ))),
        )
        .child(
            glass_panel()
                .child(group("Small cards").child(small_card_grid().children(
                    ["One avatar", "Another avatar"].map(|name| picture_card(name, "").small()),
                )))
                .child(group("A few cards that share every row").child(few_cards()))
                .child(group("A list with 1,000 rows").child(rows()))
                .child(group("A grid with 100 cards").child(cards())),
        )
}

fn widths(window: &Window) -> Tiles {
    let widths = [
        (Share::TwoThirds, false),
        (Share::Third, false),
        (Share::Half, true),
    ];
    let widths = widths.map(|(share, fills)| {
        let tile: Tile<'_> = Box::new(move |width| {
            let words = format!("{share:?}, with room for {} picture cards", width.fit());
            glass_card().child(note(words)).into_any_element()
        });
        (Width { share, fills }, tile)
    });
    tiles(widths, window)
}

fn arranged() -> impl IntoElement {
    let shares = [Share::Half, Share::Half, Share::Full];
    let order = order("arranged", shares.len(), |_, _, _, _| {});
    let cards = shares
        .into_iter()
        .zip(["First", "Second", "Third"])
        .enumerate();
    let cards = cards.map(|(index, (share, name))| {
        let card = arranged_card(name, name, (&order, index), share, |_, _, _| {});
        (share, card.pill(Some(plain_pill("Empty"))))
    });
    arranged_tiles(cards)
}

fn places() -> impl IntoElement {
    let pages = [("Friends", Icon::Friends), ("Explore", Icon::Explore)];
    let order = order("places", pages.len(), |_, _, _, _| {});
    let pages = pages.into_iter().enumerate();
    list().children(
        pages.map(|(index, (name, icon))| {
            nav_item(("place", index), icon, name).movable(&order, index)
        }),
    )
}

fn rows() -> impl IntoElement {
    let rows: Rc<[usize]> = (1..=1_000).collect();
    long_list(
        rows,
        |_| 0,
        |number, _, cx| {
            let (platform, _) = cx.global::<Ui>().platforms.ends();
            let name = format!("Sample Friend {number}");
            friend_row(avatar(name.clone(), Signal::Online), name, platform).detail("Harbor")
        },
    )
}

fn few_cards() -> impl IntoElement {
    let cards: Rc<[usize]> = (1..=5).collect();
    let card = |number: &usize, width: Pixels, _: &mut App| {
        let words = format!("{:.0} wide", f32::from(width));
        picture_card(format!("Instance {number}"), words)
    };
    long_card_grid(cards, card).sharing()
}

fn cards() -> impl IntoElement {
    let cards: Rc<[usize]> = (1..=100).collect();
    let card = |number: &usize, _: Pixels, _: &mut App| {
        picture_card(format!("Avatar {number}"), "").small()
    };
    long_card_grid(cards, card).small()
}
