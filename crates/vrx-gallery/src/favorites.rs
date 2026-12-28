//! The example to copy when building a new page.
//!
//! Everything it shows is a piece from `vrx_ui::kit`. There is no size, gap or
//! color in this file, so changing one in `tokens.rs` changes this page too.

use gpui::ParentElement;
use vrx_core::{Feature, Platform};
use vrx_ui::{Ui, kit::*};

const WORLDS: [(&str, &str); 5] = [
    ("Paper Lantern Alley", "Calm"),
    ("Sticker Shop", "Games"),
    ("Confetti Hall", "Music"),
    ("A world with a very long name", "Calm"),
    ("Camera Museum", "Games"),
];

pub fn page(ui: &Ui) -> Page {
    let page = vrx_ui::kit::page("Favorites");
    let with_favorites = |platform: &Platform| platform.supports(Feature::Favorites);
    let Some(platform) = ui.platforms.iter().find(with_favorites) else {
        return page.child(glass_panel().child(note("No platform you use has favorites.")));
    };
    let worlds = WORLDS.map(|(name, group)| picture_card(name, group).platform(platform));
    page.child(
        glass_panel()
            .child(group("Worlds").child(card_grid().growing().children(worlds)))
            .child(
                group("New").child(
                    platform_row(platform)
                        .child(title_and_detail(
                            "Harbor at Night",
                            "You were there with Sample Friend",
                        ))
                        .child(button("keep", "Keep"))
                        .child(button("let-go", "Let go").kind(ButtonKind::Danger)),
                ),
            ),
    )
}
