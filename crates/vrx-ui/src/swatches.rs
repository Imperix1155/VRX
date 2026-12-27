//! Every token drawn on its own, for the gallery. Screens do not use this.

use gpui::{App, IntoElement, ParentElement, RenderOnce, Styled, Window, div};
use vrx_core::Platform;

use crate::{
    Ui,
    kit::{columns, glass_panel, section, written},
    style::TokenStyle,
    tokens::*,
};

#[derive(IntoElement)]
pub struct Swatches;

impl RenderOnce for Swatches {
    fn render(self, _window: &mut Window, cx: &mut App) -> impl IntoElement {
        let ui = cx.global::<Ui>();
        let text = [
            (TextRole::Display, "Display"),
            (TextRole::PageTitle, "Page title"),
            (TextRole::SectionHeader, "Section header"),
            (TextRole::CardTitle, "Card title"),
            (TextRole::Body, "Body text"),
            (TextRole::Badge, "Badge"),
        ];
        let corners = [
            ("Chip", Radius::Chip),
            ("Row, control", Radius::Row),
            ("Panel", Radius::Panel),
            ("Full", Radius::Full),
        ];
        let text = text.map(|(role, sample)| div().text_role(role).child(written(sample)));
        let spaces = Space::ALL.map(|space| {
            div()
                .flex()
                .items_center()
                .spaced(ITEM_GAP)
                .child(div().pad_x(space).pad_y(CHIP_GAP).bg(ui.color(INK_MUTED)))
                .child(written(format!("{space:?}")))
        });
        let corners = corners.map(|(name, radius)| {
            div()
                .glass(Glass::Card, ui)
                .corner(radius)
                .pad(CARD_PADDING)
                .child(written(name))
        });
        let platforms = Platform::ALL.iter().map(|&platform| {
            div()
                .text_role(TextRole::CardTitle)
                .text_color(ui.color(brand(platform).tone.word))
                .child(written(platform.info().name))
        });
        glass_panel().flex_none().child(
            columns()
                .child(section("Text").children(text))
                .child(section("Spacing").children(spaces))
                .child(section("Corners").children(corners))
                .child(section("Platforms").children(platforms)),
        )
    }
}
